#!/usr/bin/env python3
"""Capture deterministic frames from pages/index.html using Playwright.

Examples:
  python build/capture.py --width 480 --height 360 --fps 15 --name animatic
  python build/capture.py --keyframes 1.8,3.1,4.8,6.2,9.2,17.2 --out out/keyframes
"""
from __future__ import annotations

import argparse
import base64
import functools
import http.server
import json
import os
import socketserver
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    """Static server with HTTP Range support required by HTML video seeking."""

    def log_message(self, *_args):
        pass

    def send_head(self):
        path = self.translate_path(self.path)
        if not Path(path).is_file():
            return super().send_head()
        range_header = self.headers.get("Range")
        if not range_header or not range_header.startswith("bytes="):
            return super().send_head()
        try:
            file_size = Path(path).stat().st_size
            start_text, end_text = range_header[6:].split(",", 1)[0].split("-", 1)
            start = int(start_text) if start_text else max(0, file_size - int(end_text))
            end = int(end_text) if end_text else file_size - 1
            end = min(end, file_size - 1)
            if start < 0 or start > end or start >= file_size:
                raise ValueError("invalid range")
        except (ValueError, IndexError):
            self.send_error(416, "Requested Range Not Satisfiable")
            return None
        f = open(path, "rb")
        f.seek(start)
        length = end - start + 1
        self.send_response(206)
        self.send_header("Content-type", self.guess_type(path))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.send_header("Content-Length", str(length))
        self.send_header("Last-Modified", self.date_time_string(Path(path).stat().st_mtime))
        self.end_headers()
        self.range_remaining = length
        return f

    def copyfile(self, source, outputfile):
        remaining = getattr(self, "range_remaining", None)
        if remaining is None:
            return super().copyfile(source, outputfile)
        try:
            while remaining > 0:
                chunk = source.read(min(64 * 1024, remaining))
                if not chunk:
                    break
                outputfile.write(chunk)
                remaining -= len(chunk)
        finally:
            self.range_remaining = None


def start_server() -> tuple[socketserver.TCPServer, str]:
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/pages/index.html"


def browser_executable() -> str | None:
    configured = os.environ.get("CHROME_PATH")
    if configured and Path(configured).is_file():
        return configured
    cache = Path.home() / ".cache" / "ms-playwright"
    candidates = sorted(cache.glob("chromium-*/chrome-linux64/chrome"))
    if candidates:
        return str(candidates[-1])
    puppeteer = sorted(Path.home().glob(".cache/puppeteer/chrome/linux-*/chrome-linux64/chrome"))
    return str(puppeteer[-1]) if puppeteer else None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--width", type=int, default=480)
    ap.add_argument("--height", type=int, default=360)
    ap.add_argument("--fps", type=int, default=15)
    ap.add_argument("--start", type=float, default=0.0)
    ap.add_argument("--end", type=float)
    ap.add_argument("--name", default="frames")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--quality", type=int, default=92)
    ap.add_argument("--keyframes", help="Comma-separated times; writes named PNGs instead of a sequence")
    ap.add_argument("--format", choices=["jpeg", "png"], default="jpeg")
    args = ap.parse_args()

    timeline = json.loads((ROOT / "config" / "timeline.json").read_text())
    duration = float(timeline["output"]["duration"])
    end = duration if args.end is None else min(args.end, duration)
    out = args.out or (ROOT / "out" / args.name)
    out = out if out.is_absolute() else ROOT / out
    out.mkdir(parents=True, exist_ok=True)

    httpd, url = start_server()
    try:
        with sync_playwright() as pw:
            launch_args = ["--no-sandbox", "--disable-dev-shm-usage", "--allow-file-access-from-files"]
            exe = browser_executable()
            browser = pw.chromium.launch(executable_path=exe, args=launch_args)
            page = browser.new_page(
                viewport={"width": args.width, "height": args.height},
                device_scale_factor=1,
            )
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.goto(f"{url}?w={args.width}&h={args.height}", wait_until="load")
            page.wait_for_function("window.__ready === true", timeout=60000)

            def capture_at(t: float, path: Path, image_format: str) -> None:
                page.evaluate("async t => { await window.__seek(t); }", t)
                mime = "image/png" if image_format == "png" else "image/jpeg"
                data = page.evaluate(
                    """({mime, quality}) => {
                      const canvas = document.querySelector('#stage');
                      return canvas.toDataURL(mime, quality).split(',')[1];
                    }""",
                    {"mime": mime, "quality": args.quality / 100},
                )
                path.write_bytes(base64.b64decode(data))

            if args.keyframes:
                times = [float(v) for v in args.keyframes.split(",") if v.strip()]
                for index, t in enumerate(times, 1):
                    path = out / f"key_{index:02d}_{t:05.2f}.png"
                    capture_at(t, path, "png")
                    print(path.relative_to(ROOT), flush=True)
            else:
                if end <= args.start:
                    raise SystemExit("--end must be greater than --start")
                step = 1.0 / args.fps
                first = int(round(args.start * args.fps))
                count = int(round((end - args.start) * args.fps))
                for i in range(count):
                    t = args.start + i * step
                    frame_index = first + i
                    extension = "png" if args.format == "png" else "jpg"
                    path = out / f"f_{frame_index:05d}.{extension}"
                    capture_at(t, path, args.format)
                    if i % max(1, args.fps * 2) == 0 or i == count - 1:
                        print(f"{args.name}: {i + 1}/{count} t={t:.2f}s", flush=True)
            browser.close()
            if errors:
                raise RuntimeError("Browser errors: " + "\n".join(errors))
    finally:
        httpd.shutdown()
        httpd.server_close()

    print(f"Done -> {out}")


if __name__ == "__main__":
    main()
