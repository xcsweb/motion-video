#!/usr/bin/env python3
"""Green-screen keying with despill, alpha edge cleanup and visual QA.

Video output is QuickTime/MOV with alpha (qtrle/argb), usable in editing apps.
Use --png-sequence for the deterministic renderer. Image output is RGBA PNG.

Examples:
  python build/chroma_key.py --input assets/input/take01.mp4 \
    --out assets/normalized/take01_alpha.mov --sample out/qa/keying/take01.jpg
  python build/chroma_key.py --input assets/input/take01.mp4 \
    --out assets/normalized/take01_alpha --png-sequence --fps 30
  python build/chroma_key.py --input assets/input/portrait.jpg \
    --out assets/photos/person_cutout.png --photo

Note: this FFmpeg build was observed to drop WebM alpha. WebM output is therefore
rejected explicitly; verify hair/edges with --sample before keying a whole take.
"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]


def key_frame(bgr: np.ndarray, similarity=0.10, smoothness=0.08, despill=0.65,
              green=None, crop=None) -> tuple[np.ndarray, np.ndarray]:
    if crop:
        x, y, w, h = crop
        bgr = bgr[y:y+h, x:x+w].copy()
    work = bgr.astype(np.float32) / 255.0
    b, g, r = work[:, :, 0], work[:, :, 1], work[:, :, 2]
    # Estimate the actual screen colour from the border unless explicitly set.
    border = np.concatenate([bgr[:12].reshape(-1,3), bgr[-12:].reshape(-1,3),
                             bgr[:,:12].reshape(-1,3), bgr[:,-12:].reshape(-1,3)])
    if green is None:
        green_bgr = np.median(border, axis=0).astype(np.uint8)
    else:
        green_bgr = np.array(green[::-1], dtype=np.uint8)
    # Chroma distance is less sensitive to lighting than raw RGB distance.
    ycc = cv2.cvtColor(bgr, cv2.COLOR_BGR2YCrCb).astype(np.float32)
    chroma = ycc[:, :, 1:]
    target_ycc = cv2.cvtColor(green_bgr.reshape(1,1,3), cv2.COLOR_BGR2YCrCb)[0, 0].astype(np.float32)
    dist = np.linalg.norm(chroma-target_ycc[1:], axis=2) / 135.0
    green_excess = np.clip(g-np.maximum(r, b), 0, 1)
    score = dist*1.65 - green_excess*.28
    lo = max(.005, similarity)
    hi = lo + max(.012, smoothness)
    alpha = np.clip((score-lo)/(hi-lo), 0, 1)
    # Preserve soft edges but remove isolated green noise.
    alpha8 = (alpha*255).astype(np.uint8)
    alpha8 = cv2.morphologyEx(alpha8, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    alpha8 = cv2.GaussianBlur(alpha8, (3, 3), .55)
    alpha = alpha8.astype(np.float32)/255.0
    # Suppress green contamination on hair and translucent fabric.
    rbmax = np.maximum(r, b)
    spill = np.clip((g-rbmax)*despill, 0, 1)
    g = g-spill*(1-alpha*.35)
    work[:, :, 1] = np.clip(g, 0, 1)
    rgba = np.dstack([np.clip(work*255, 0, 255).astype(np.uint8), alpha8])
    return rgba, alpha8


def checker_preview(rgba: np.ndarray) -> np.ndarray:
    h, w = rgba.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    tile = 32
    board = np.where(((xx//tile+yy//tile)%2)[..., None] == 0, 42, 72).astype(np.uint8)
    board = np.repeat(board, 3, axis=2)
    a = rgba[:, :, 3:4].astype(np.float32)/255
    fg = rgba[:, :, :3]
    return (fg*a+board*(1-a)).astype(np.uint8)


def process_photo(args):
    image = cv2.imread(str(args.input), cv2.IMREAD_COLOR)
    if image is None: raise SystemExit(f"Cannot read {args.input}")
    rgba, alpha = key_frame(image, args.similarity, args.smoothness, args.despill, green=args.green, crop=args.crop)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(args.out), rgba)
    if args.sample:
        args.sample.parent.mkdir(parents=True, exist_ok=True)
        preview = checker_preview(rgba)
        cv2.imwrite(str(args.sample), preview)
    print(json.dumps({"output":str(args.out),"size":[rgba.shape[1],rgba.shape[0]],
                      "transparentPercent":round(float((alpha<16).mean()*100),2)},ensure_ascii=False))


def process_png_sequence(args, cap, fps):
    args.out.mkdir(parents=True, exist_ok=True)
    source_fps = cap.get(cv2.CAP_PROP_FPS) or fps
    output_fps = args.fps or source_fps
    start = args.start or 0
    end = start+args.duration if args.duration else None
    cap.set(cv2.CAP_PROP_POS_MSEC,start*1000)
    interval = source_fps/output_fps
    source_index = round(start*source_fps)
    output_index = 0
    saved = set()
    while True:
        ok, frame = cap.read()
        if not ok or (end is not None and source_index/source_fps > end): break
        target_source = round((start+output_index/output_fps)*source_fps)
        if source_index >= target_source:
            rgba, alpha = key_frame(frame,args.similarity,args.smoothness,args.despill,green=args.green,crop=args.crop)
            path=args.out/f"f_{output_index:05d}.png"
            cv2.imwrite(str(path),rgba)
            if args.sample and output_index in {0,round(output_fps*.5)}:
                args.sample.parent.mkdir(parents=True,exist_ok=True)
                cv2.imwrite(str(args.sample),checker_preview(rgba))
            output_index += 1
        source_index += 1
    print(json.dumps({"output":str(args.out),"frames":output_index,"fps":output_fps,"alpha":"RGBA PNG"},ensure_ascii=False))


def process_video(args):
    cap = cv2.VideoCapture(str(args.input))
    if not cap.isOpened(): raise SystemExit(f"Cannot open {args.input}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)); height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if args.crop:
        x,y,w,h=args.crop; width,height=w,h
    if args.png_sequence:
        return process_png_sequence(args,cap,fps)
    if width%2 or height%2: raise SystemExit("Output/crop dimensions must be even for video output")
    if args.out.suffix.lower() == ".webm":
        raise SystemExit("This FFmpeg build drops WebM alpha; use .mov (qtrle) or --png-sequence")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    if args.out.suffix.lower() == ".mov":
        codec, pix_fmt = "qtrle", "argb"
    elif args.out.suffix.lower() == ".mkv":
        codec, pix_fmt = "ffv1", "bgra"
    else:
        raise SystemExit("Video output must be .mov, .mkv, or a directory with --png-sequence")
    command = ["ffmpeg","-y","-hide_banner","-loglevel","warning",
        "-f","rawvideo","-pix_fmt","bgra","-s",f"{width}x{height}","-r",str(fps),"-i","-",
        "-an","-c:v",codec,"-pix_fmt",pix_fmt,str(args.out)]
    proc = subprocess.Popen(command, stdin=subprocess.PIPE)
    sample_times = {float(x) for x in args.sample_times.split(",")} if args.sample_times else {1.0,3.0}
    saved = set(); count=0; report=[]
    while True:
        ok, frame = cap.read()
        if not ok: break
        t=count/fps
        rgba,alpha=key_frame(frame,args.similarity,args.smoothness,args.despill,green=args.green,crop=args.crop)
        proc.stdin.write(rgba.tobytes())
        if args.sample and any(abs(t-s)<.5/fps for s in sample_times):
            key=min(sample_times,key=lambda s:abs(t-s))
            if key not in saved:
                path=args.sample.parent/f"{args.sample.stem}_{key:05.2f}.jpg"
                path.parent.mkdir(parents=True,exist_ok=True)
                cv2.imwrite(str(path),checker_preview(rgba))
                saved.add(key); report.append(str(path))
        count+=1
        if count%int(fps*2)==0: print(f"{t:.1f}s",flush=True)
    cap.release(); proc.stdin.close(); code=proc.wait()
    if code: raise SystemExit(f"FFmpeg exited {code}")
    print(json.dumps({"output":str(args.out),"frames":count,"fps":fps,"samples":report},ensure_ascii=False))


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--input",type=Path,required=True)
    ap.add_argument("--out",type=Path,required=True)
    ap.add_argument("--photo",action="store_true",help="Input is one image; output RGBA PNG")
    ap.add_argument("--png-sequence",action="store_true",help="Video input: write f_00000.png with alpha instead of WebM")
    ap.add_argument("--start",type=float,default=0,help="Video start time for PNG sequence")
    ap.add_argument("--duration",type=float,help="Video duration for PNG sequence")
    ap.add_argument("--fps",type=float,help="Output FPS for PNG sequence (default: source FPS)")
    ap.add_argument("--similarity",type=float,default=.10,help="Higher removes more green")
    ap.add_argument("--green",type=int,nargs=3,metavar=("R","G","B"),help="Override screen colour; default: border median")
    ap.add_argument("--smoothness",type=float,default=.08,help="Alpha edge transition width")
    ap.add_argument("--despill",type=float,default=.65,help="Green spill suppression 0..1")
    ap.add_argument("--crop",type=int,nargs=4,metavar=("X","Y","W","H"))
    ap.add_argument("--sample",type=Path,help="QA preview path")
    ap.add_argument("--sample-times",default="1,3",help="Video QA times in seconds")
    args=ap.parse_args()
    args.input = args.input if args.input.is_absolute() else ROOT/args.input
    args.out = args.out if args.out.is_absolute() else ROOT/args.out
    if args.sample: args.sample = args.sample if args.sample.is_absolute() else ROOT/args.sample
    if args.photo: process_photo(args)
    else: process_video(args)

if __name__ == "__main__": main()
