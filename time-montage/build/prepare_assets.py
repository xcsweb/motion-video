#!/usr/bin/env python3
"""Index user media without modifying originals.

- videos: ffprobe metadata, optional H.264/AAC normalization, 12-frame contact sheet
- images: EXIF orientation applied to a normalized copy, thumbnail contact sheet
- manifest: config/assets.manifest.json with candidate times; no automatic selection
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
INPUT = ROOT / "assets" / "input"
NORMALIZED = ROOT / "assets" / "normalized"
SHEETS = ROOT / "out" / "qa" / "asset_sheets"
MANIFEST = ROOT / "config" / "assets.manifest.json"
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
VIDEO_EXT = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}
FONT_PATH = "/usr/share/fonts/opentype/noto-cjk-otf/NotoSansCJKsc-Regular.otf"


def run(args: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(args, check=True, capture_output=True, text=True)


def probe(path: Path) -> dict:
    result = run([
        "ffprobe", "-v", "error", "-show_format", "-show_streams",
        "-of", "json", str(path),
    ])
    return json.loads(result.stdout)


def duration_of(metadata: dict) -> float:
    try:
        return float(metadata.get("format", {}).get("duration", 0))
    except (TypeError, ValueError):
        return 0.0


def normalize_video(path: Path) -> Path:
    output = NORMALIZED / f"{path.stem}.mp4"
    if output.exists() and output.stat().st_mtime >= path.stat().st_mtime:
        return output
    subprocess.run([
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "warning", "-i", str(path),
        "-map", "0:v:0", "-map", "0:a?", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        "-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
        "-movflags", "+faststart", str(output),
    ], check=True)
    return output


def normalize_image(path: Path) -> Path:
    output = NORMALIZED / f"{path.stem}.jpg"
    if output.exists() and output.stat().st_mtime >= path.stat().st_mtime:
        return output
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        if max(im.size) > 2600:
            im.thumbnail((2600, 2600), Image.Resampling.LANCZOS)
        im.save(output, quality=94)
    return output


def frame_at(video: Path, t: float, output: Path) -> bool:
    proc = subprocess.run([
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-ss", f"{t:.3f}",
        "-i", str(video), "-frames:v", "1", "-vf", "scale=320:-2", str(output),
    ], capture_output=True)
    return proc.returncode == 0 and output.exists()


def image_frame(image: Path, output: Path) -> bool:
    try:
        with Image.open(image) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((320, 240), Image.Resampling.LANCZOS)
            im.save(output, quality=90)
        return True
    except Exception:
        return False


def make_sheet(frames: list[tuple[str, Path]], output: Path, columns: int = 3) -> None:
    if not frames:
        return
    cell_w, cell_h = 344, 278
    rows = (len(frames) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * cell_w, rows * cell_h), (18, 20, 27))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.truetype(FONT_PATH, 19) if Path(FONT_PATH).exists() else ImageFont.load_default()
    for i, (label, path) in enumerate(frames):
        x = (i % columns) * cell_w + 12
        y = (i // columns) * cell_h + 10
        try:
            with Image.open(path) as im:
                im = im.convert("RGB")
                im.thumbnail((320, 230), Image.Resampling.LANCZOS)
                sheet.paste(im, (x + (320 - im.width) // 2, y))
        except Exception:
            pass
        draw.text((x, y + 236), label, font=font, fill=(240, 238, 228))
    output.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(output, quality=90)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--normalize", action="store_true", help="Transcode videos and EXIF-correct images")
    args = ap.parse_args()
    INPUT.mkdir(parents=True, exist_ok=True)
    NORMALIZED.mkdir(parents=True, exist_ok=True)
    SHEETS.mkdir(parents=True, exist_ok=True)

    files = sorted(p for p in INPUT.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXT | VIDEO_EXT)
    entries = []
    for path in files:
        kind = "video" if path.suffix.lower() in VIDEO_EXT else "image"
        metadata = probe(path)
        duration = duration_of(metadata)
        normalized = None
        if args.normalize:
            normalized = normalize_video(path) if kind == "video" else normalize_image(path)
            metadata = probe(normalized)
            duration = duration_of(metadata)
        visual = normalized or path
        frames = []
        frame_paths = []
        if kind == "video" and duration > 0:
            times = [min(duration - 0.08, duration * (i + 0.5) / 12) for i in range(12)]
        else:
            times = [0.0]
        temp_dir = SHEETS / f"{path.stem}_frames"
        temp_dir.mkdir(exist_ok=True)
        for i, t in enumerate(times):
            frame_path = temp_dir / f"f_{i:02d}.jpg"
            ok = frame_at(visual, t, frame_path) if kind == "video" else image_frame(visual, frame_path)
            if ok:
                frame_paths.append(frame_path)
                frames.append((f"{path.name}  {t:05.2f}s" if kind == "video" else path.name, frame_path))
        sheet = SHEETS / f"{path.stem}.jpg"
        make_sheet(frames, sheet)
        entries.append({
            "id": path.stem,
            "kind": kind,
            "originalPath": str(path.relative_to(ROOT)),
            "normalizedPath": str(normalized.relative_to(ROOT)) if normalized else None,
            "duration": duration,
            "probe": metadata,
            "contactSheet": str(sheet.relative_to(ROOT)),
            "candidateTimes": times,
            "selected": False,
            "importantPhoto": False,
            "notes": "",
        })
        print(f"Indexed {path.name}: {kind}, {duration:.2f}s, sheet={sheet.relative_to(ROOT)}")

    manifest = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "inputDirectory": "assets/input",
        "note": "Review contact sheets, then mark selected ranges and important photos. No original media is modified.",
        "count": len(entries),
        "assets": entries,
        "missingRequiredInput": len(entries) == 0,
        "nextStep": "Upload 1-3 person clips or 5-10 person images and 8-20 memory photos to assets/input, then rerun.",
    }
    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    print(f"Manifest: {MANIFEST}")


if __name__ == "__main__":
    main()
