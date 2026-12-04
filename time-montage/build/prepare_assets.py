#!/usr/bin/env python3
"""Index user media without modifying originals; create contact sheets and manifest."""
from __future__ import annotations

import argparse
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
INPUT = ROOT / "assets/input"
NORMALIZED = ROOT / "assets/normalized"
SHEETS = ROOT / "out/qa/asset_sheets"
MANIFEST = ROOT / "config/assets.manifest.json"
IMAGE_EXT = {".jpg",".jpeg",".png",".webp",".bmp"}
VIDEO_EXT = {".mp4",".mov",".mkv",".webm",".m4v",".avi"}
FONT = "/usr/share/fonts/opentype/noto-cjk-otf/NotoSansCJKsc-Regular.otf"


def probe(path):
    result = subprocess.run(["ffprobe","-v","error","-show_format","-show_streams","-of","json",str(path)],
                            check=True,capture_output=True,text=True)
    return json.loads(result.stdout)


def duration(metadata):
    try: return float(metadata.get("format",{}).get("duration",0))
    except (TypeError,ValueError): return 0.0


def normalize_video(path):
    output = NORMALIZED / f"{path.stem}.mp4"
    if output.exists() and output.stat().st_mtime >= path.stat().st_mtime: return output
    subprocess.run(["ffmpeg","-y","-hide_banner","-loglevel","warning","-i",str(path),
        "-map","0:v:0","-map","0:a?","-vf","scale=trunc(iw/2)*2:trunc(ih/2)*2","-r","30",
        "-c:v","libx264","-preset","medium","-crf","18","-pix_fmt","yuv420p",
        "-c:a","aac","-b:a","192k","-ar","48000","-movflags","+faststart",str(output)],check=True)
    return output


def normalize_image(path):
    output = NORMALIZED / f"{path.stem}.jpg"
    if output.exists() and output.stat().st_mtime >= path.stat().st_mtime: return output
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im).convert("RGB")
        if max(im.size)>2600: im.thumbnail((2600,2600),Image.Resampling.LANCZOS)
        im.save(output,quality=94)
    return output


def video_frame(path,t,out):
    proc = subprocess.run(["ffmpeg","-y","-hide_banner","-loglevel","error","-ss",f"{t:.3f}",
        "-i",str(path),"-frames:v","1","-vf","scale=320:-2",str(out)],capture_output=True)
    return proc.returncode==0 and out.exists()


def image_frame(path,out):
    try:
        with Image.open(path) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((320,240),Image.Resampling.LANCZOS)
            im.save(out,quality=90)
        return True
    except Exception: return False


def contact_sheet(frames,out,columns=3):
    if not frames: return
    cw,ch = 344,278
    rows = (len(frames)+columns-1)//columns
    sheet = Image.new("RGB",(columns*cw,rows*ch),(18,20,27))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.truetype(FONT,19) if Path(FONT).exists() else ImageFont.load_default()
    for i,(label,path) in enumerate(frames):
        x,y = (i%columns)*cw+12,(i//columns)*ch+10
        try:
            with Image.open(path) as im:
                im = im.convert("RGB"); im.thumbnail((320,230),Image.Resampling.LANCZOS)
                sheet.paste(im,(x+(320-im.width)//2,y))
        except Exception: pass
        draw.text((x,y+236),label,font=font,fill=(240,238,228))
    out.parent.mkdir(parents=True,exist_ok=True)
    sheet.save(out,quality=90)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--normalize",action="store_true")
    args = ap.parse_args()
    INPUT.mkdir(parents=True,exist_ok=True); NORMALIZED.mkdir(parents=True,exist_ok=True)
    files = sorted(p for p in INPUT.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXT|VIDEO_EXT)
    assets=[]
    for path in files:
        kind = "video" if path.suffix.lower() in VIDEO_EXT else "image"
        metadata = probe(path); dur = duration(metadata); normalized=None
        if args.normalize:
            normalized = normalize_video(path) if kind=="video" else normalize_image(path)
            metadata = probe(normalized); dur = duration(metadata)
        visual = normalized or path
        times = [min(dur-.08,dur*(i+.5)/12) for i in range(12)] if kind=="video" and dur>0 else [0]
        frame_dir = SHEETS/f"{path.stem}_frames"; frame_dir.mkdir(parents=True,exist_ok=True)
        frames=[]
        for i,t in enumerate(times):
            frame = frame_dir/f"f_{i:02d}.jpg"
            ok = video_frame(visual,t,frame) if kind=="video" else image_frame(visual,frame)
            if ok:
                label = f"{path.name}  {t:05.2f}s" if kind=="video" else path.name
                frames.append((label,frame))
        sheet = SHEETS/f"{path.stem}.jpg"; contact_sheet(frames,sheet)
        assets.append({"id":path.stem,"kind":kind,"originalPath":str(path.relative_to(ROOT)),
            "normalizedPath":str(normalized.relative_to(ROOT)) if normalized else None,
            "duration":dur,"probe":metadata,"contactSheet":str(sheet.relative_to(ROOT)),
            "candidateTimes":times,"selected":False,"importantPhoto":False,"notes":""})
        print(f"Indexed {path.name}: {kind}, {dur:.2f}s")
    manifest = {"schemaVersion":1,"generatedAt":datetime.now(timezone.utc).isoformat(),
        "inputDirectory":"assets/input","note":"Review sheets, then mark selected ranges and important photos. Originals are never modified.",
        "count":len(assets),"assets":assets,"missingRequiredInput":not assets,
        "nextStep":"Add person clips/images and 8-20 memory photos, rerun with --normalize."}
    MANIFEST.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+"\n")
    print("Manifest",MANIFEST)


if __name__ == "__main__": main()
