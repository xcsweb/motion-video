#!/usr/bin/env python3
"""Capture deterministic frames through window.__seek(t)."""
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


class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def send_head(self):
        path = self.translate_path(self.path)
        if not Path(path).is_file() or not self.headers.get("Range", "").startswith("bytes="):
            return super().send_head()
        try:
            size = Path(path).stat().st_size
            raw = self.headers["Range"][6:].split(",", 1)[0].split("-", 1)
            start = int(raw[0]) if raw[0] else max(0, size - int(raw[1]))
            end = int(raw[1]) if raw[1] else size - 1
            end = min(end, size - 1)
            if start < 0 or start > end or start >= size:
                raise ValueError
        except (ValueError, IndexError):
            self.send_error(416)
            return None
        f = open(path, "rb")
        f.seek(start)
        self.range_remaining = end - start + 1
        self.send_response(206)
        self.send_header("Content-type", self.guess_type(path))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(self.range_remaining))
        self.end_headers()
        return f

    def copyfile(self, source, outputfile):
        remaining = getattr(self, "range_remaining", None)
        if remaining is None:
            return super().copyfile(source, outputfile)
        try:
            while remaining > 0:
                chunk = source.read(min(65536, remaining))
                if not chunk:
                    break
                outputfile.write(chunk)
                remaining -= len(chunk)
        finally:
            self.range_remaining = None


def start_server():
    httpd = socketserver.TCPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(ROOT)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/pages/index.html"


def chrome_path():
    if os.environ.get("CHROME_PATH") and Path(os.environ["CHROME_PATH"]).is_file():
        return os.environ["CHROME_PATH"]
    candidates = sorted(Path.home().glob(".cache/ms-playwright/chromium-*/chrome-linux64/chrome"))
    if candidates:
        return str(candidates[-1])
    candidates = sorted(Path.home().glob(".cache/puppeteer/chrome/linux-*/chrome-linux64/chrome"))
    return str(candidates[-1]) if candidates else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--width", type=int, default=480)
    ap.add_argument("--height", type=int, default=360)
    ap.add_argument("--fps", type=int, default=15)
    ap.add_argument("--start", type=float, default=0)
    ap.add_argument("--end", type=float)
    ap.add_argument("--name", default="frames")
    ap.add_argument("--out", type=Path)
    ap.add_argument("--keyframes", help="Comma-separated times; writes PNGs")
    ap.add_argument("--format", choices=["jpeg", "png"], default="jpeg")
    args = ap.parse_args()

    timeline = json.loads((ROOT / "config/timeline.json").read_text())
    duration = timeline["output"]["duration"]
    end = duration if args.end is None else min(args.end, duration)
    out = args.out or ROOT / "out" / args.name
    out = out if out.is_absolute() else ROOT / out
    out.mkdir(parents=True, exist_ok=True)

    httpd, url = start_server()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=chrome_path(), args=["--no-sandbox", "--disable-dev-shm-usage"])
            page = browser.new_page(viewport={"width": args.width, "height": args.height})
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            page.goto(f"{url}?w={args.width}&h={args.height}", wait_until="load")
            page.wait_for_function("window.__ready === true", timeout=60000)

            def capture(t, path, image_format="jpeg"):
                page.evaluate("async t => { await window.__seek(t); }", t)
                data = page.evaluate("""({mime, quality}) => {
                    const c = document.querySelector('#stage');
                    return c.toDataURL(mime, quality).split(',')[1];
                }""", {"mime": "image/png" if image_format == "png" else "image/jpeg", "quality": .92})
                path.write_bytes(base64.b64decode(data))

            if args.keyframes:
                for i, value in enumerate(args.keyframes.split(","), 1):
                    t = float(value)
                    path = out / f"key_{i:02d}_{t:05.2f}.png"
                    capture(t, path, "png")
                    print(path.relative_to(ROOT), flush=True)
            else:
                count = round((end - args.start) * args.fps)
                first = round(args.start * args.fps)
                for i in range(count):
                    t = args.start + i / args.fps
                    ext = "png" if args.format == "png" else "jpg"
                    capture(t, out / f"f_{first+i:05d}.{ext}", args.format)
                    if i % (args.fps * 2) == 0 or i == count - 1:
                        print(f"{i+1}/{count} t={t:.2f}", flush=True)
            browser.close()
            if errors:
                raise RuntimeError("\n".join(errors))
    finally:
        httpd.shutdown()
        httpd.server_close()
    print("Done", out)


if __name__ == "__main__":
    main()
