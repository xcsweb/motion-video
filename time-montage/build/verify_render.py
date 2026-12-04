#!/usr/bin/env python3
"""Reproducible browser-render checks: raw-pixel determinism and real video seeking."""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
from capture import ROOT, browser_executable, start_server  # noqa: E402

QA = ROOT / "out" / "qa"
QA.mkdir(parents=True, exist_ok=True)


def launch(pw):
    return pw.chromium.launch(
        executable_path=browser_executable(),
        args=["--no-sandbox", "--disable-dev-shm-usage"],
    )


def raw_hash(page) -> str:
    # SHA-256 over deterministic RGBA bytes, not a non-standard lossy thumbnail hash.
    return page.evaluate(
        """async () => {
          const c = document.querySelector('#stage');
          const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          const bytes = new Uint8Array(data.buffer);
          const digest = await crypto.subtle.digest('SHA-256', bytes);
          return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
        }"""
    )


def png_data(page) -> bytes:
    import base64
    data = page.evaluate("() => document.querySelector('#stage').toDataURL('image/png').split(',')[1]")
    return base64.b64decode(data)


def config_fingerprint() -> dict:
    files = ["config/timeline.json", "config/copy.json", "pages/app.js", "pages/index.html"]
    return {
        "algorithm": "sha256",
        "files": {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in files},
    }


def determinism() -> dict:
    httpd, url = start_server()
    rows = []
    try:
        with sync_playwright() as pw:
            browser = launch(pw)
            page = browser.new_page(viewport={"width": 480, "height": 360})
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.goto(url + "?w=480&h=360", wait_until="load")
            page.wait_for_function("window.__ready === true", timeout=60000)
            for t in [3.1, 9.2, 17.2]:
                hashes = []
                for repeat in range(2):
                    page.evaluate("async t => { await window.__seek(t); }", t)
                    hashes.append(raw_hash(page))
                    if repeat == 0:
                        (QA / f"determinism_{t:05.2f}.png").write_bytes(png_data(page))
                rows.append({
                    "t": t,
                    "algorithm": "SHA-256 over raw canvas RGBA bytes",
                    "width": 480,
                    "height": 360,
                    "first": hashes[0],
                    "second": hashes[1],
                    "identical": hashes[0] == hashes[1],
                })
            browser.close()
            if errors:
                raise RuntimeError(errors)
    finally:
        httpd.shutdown()
        httpd.server_close()
    report = {
        "check": "determinism",
        "passed": all(r["identical"] for r in rows),
        "configFingerprint": config_fingerprint(),
        "command": "python build/verify_render.py determinism",
        "frames": rows,
    }
    (QA / "determinism.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    return report


def video_seek() -> dict:
    video = ROOT / "assets" / "normalized" / "_seek_test.mp4"
    video.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc2=size=900x650:rate=30",
        "-vf", "drawtext=text='%{pts\\:hms}':x=40:y=40:fontsize=54:fontcolor=white:box=1:boxcolor=black@0.7",
        "-t", "4", "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p", str(video),
    ], check=True)
    source_sha256 = hashlib.sha256(video.read_bytes()).hexdigest()
    timeline = json.loads((ROOT / "config" / "timeline.json").read_text())
    timeline.update({
        "placeholderBadge": False,
        "titles": [],
        "captions": [],
        "transitions": [],
        "heroCard": {"enabled": False},
        "ending": {"fadeStart": 99, "fadeDuration": 0.1},
    })
    timeline["photos"]["items"] = []
    timeline["segments"] = [{
        "id": "seektest",
        "start": 0,
        "end": 19.2,
        "src": "normalized/_seek_test.mp4",
        "type": "video",
        "sourceStart": 0,
        "camera": {"zoomFrom": 1, "zoomTo": 1, "focusX": 720, "focusY": 540},
    }]
    httpd, url = start_server()
    rows = []
    try:
        with sync_playwright() as pw:
            browser = launch(pw)
            page = browser.new_page(viewport={"width": 480, "height": 360})
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))

            def fulfill(route):
                route.fulfill(status=200, content_type="application/json", body=json.dumps(timeline))

            page.route("**/config/timeline.json", fulfill)
            page.goto(url + "?w=480&h=360", wait_until="load")
            page.wait_for_function("window.__ready === true", timeout=60000)
            for t in [1.2, 3.1, 0.6]:
                page.evaluate("async t => { await window.__seek(t); }", t)
                current = page.evaluate("() => document.querySelector('video')?.currentTime")
                digest = raw_hash(page)
                image = png_data(page)
                (QA / f"video_seek_{t:04.1f}.png").write_bytes(image)
                rows.append({"timelineTime": t, "videoCurrentTime": current, "rawRgbaSha256": digest,
                             "withinTolerance": abs(current - t) <= 1 / 30})
            browser.close()
            if errors:
                raise RuntimeError(errors)
    finally:
        httpd.shutdown()
        httpd.server_close()
    different = len({r["rawRgbaSha256"] for r in rows}) == len(rows)
    report = {
        "check": "video_seek",
        "passed": all(r["withinTolerance"] for r in rows) and different,
        "toleranceSeconds": 1 / 30,
        "sourceSha256": source_sha256,
        "configFingerprint": config_fingerprint(),
        "command": "python build/verify_render.py video",
        "frames": rows,
        "allFramesDifferent": different,
        "note": "Synthetic testsrc source tests seek mechanics only; final source-in/out and A/V sync still require real media QA.",
    }
    (QA / "video_seek.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    video.unlink(missing_ok=True)
    return report


def main() -> None:
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    reports = []
    if which in {"all", "determinism"}:
        reports.append(determinism())
    if which in {"all", "video"}:
        reports.append(video_seek())
    print(json.dumps(reports, ensure_ascii=False, indent=2))
    if not all(r.get("passed") for r in reports):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
