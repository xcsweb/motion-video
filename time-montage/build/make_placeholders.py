#!/usr/bin/env python3
"""Generate clearly-labelled, original placeholder art and a temp procedural score."""
from __future__ import annotations

import math
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
PHOTOS = ROOT / "assets" / "photos"
AUDIO = ROOT / "assets" / "audio"
PHOTOS.mkdir(parents=True, exist_ok=True)
AUDIO.mkdir(parents=True, exist_ok=True)
FONT = "/usr/share/fonts/opentype/noto-cjk-otf/NotoSansCJKsc-Regular.otf"


def font(size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT, size)


def person(path: Path, coat: tuple[int, int, int], face: tuple[int, int, int]) -> None:
    scale = 2
    w, h = 900 * scale, 1300 * scale
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    def box(coords):
        return tuple(int(v * scale) for v in coords)

    # Soft shadow behind the mannequin.
    shadow = Image.new("RGBA", im.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.ellipse(box((170, 1160, 740, 1300)), fill=(0, 0, 20, 70))
    shadow = shadow.filter(ImageFilter.GaussianBlur(28 * scale))
    im.alpha_composite(shadow)
    d = ImageDraw.Draw(im)

    # Neck and face.
    d.rounded_rectangle(box((390, 410, 510, 590)), radius=45 * scale, fill=face)
    d.ellipse(box((315, 145, 585, 485)), fill=face)
    # Hair, deliberately stylized and featureless.
    d.ellipse(box((300, 115, 600, 390)), fill=(24, 27, 34, 255))
    d.polygon([(310*scale, 300*scale), (330*scale, 170*scale), (420*scale, 120*scale),
               (565*scale, 160*scale), (600*scale, 305*scale), (555*scale, 255*scale),
               (520*scale, 320*scale), (475*scale, 235*scale), (420*scale, 315*scale),
               (380*scale, 230*scale), (340*scale, 330*scale)], fill=(24, 27, 34, 255))
    # Minimal facial marks.
    d.line(box((385, 325, 410, 325)), fill=(70, 57, 52, 180), width=4 * scale)
    d.line(box((492, 325, 517, 325)), fill=(70, 57, 52, 180), width=4 * scale)
    d.line(box((450, 340, 443, 380, 458, 382)), fill=(120, 91, 80, 130), width=3 * scale)

    # Turtleneck and coat body.
    d.polygon([(350*scale, 520*scale), (450*scale, 490*scale), (550*scale, 520*scale),
               (610*scale, 1300*scale), (285*scale, 1300*scale)], fill=(17, 19, 25, 255))
    d.rounded_rectangle(box((385, 475, 520, 635)), radius=42 * scale, fill=(13, 15, 20, 255))
    d.polygon([(295*scale, 540*scale), (380*scale, 500*scale), (438*scale, 610*scale),
               (390*scale, 850*scale), (325*scale, 1040*scale), (230*scale, 1300*scale),
               (105*scale, 1300*scale), (185*scale, 760*scale)], fill=coat)
    d.polygon([(550*scale, 510*scale), (640*scale, 555*scale), (710*scale, 800*scale),
               (790*scale, 1300*scale), (665*scale, 1300*scale), (570*scale, 1030*scale),
               (510*scale, 810*scale), (492*scale, 615*scale)], fill=coat)
    # Lapels and fabric highlights.
    d.polygon([(375*scale, 525*scale), (438*scale, 610*scale), (390*scale, 790*scale),
               (340*scale, 590*scale)], fill=(44, 48, 58, 255))
    d.polygon([(523*scale, 525*scale), (492*scale, 615*scale), (548*scale, 790*scale),
               (590*scale, 590*scale)], fill=(37, 41, 50, 255))
    d.line(box((270, 740, 230, 1110)), fill=(65, 70, 82, 100), width=5 * scale)
    d.line(box((635, 745, 680, 1110)), fill=(65, 70, 82, 90), width=5 * scale)

    # One hand raised near the chest; the actual memory card is rendered by the template.
    d.ellipse(box((245, 625, 355, 745)), fill=face)
    d.rounded_rectangle(box((250, 680, 340, 860)), radius=38 * scale, fill=coat)
    # Other hand slightly open.
    d.ellipse(box((610, 760, 700, 865)), fill=face)

    im = im.resize((w // 2, h // 2), Image.Resampling.LANCZOS)
    im.save(path)


def memory(path: Path, index: int) -> None:
    w, h = 900, 650
    rng = np.random.default_rng(1000 + index)
    palettes = [
        ((33, 67, 120), (224, 177, 139)), ((30, 83, 91), (218, 211, 167)),
        ((74, 52, 99), (234, 164, 142)), ((52, 74, 58), (207, 218, 170)),
        ((105, 70, 55), (239, 205, 159)), ((38, 48, 79), (157, 188, 220)),
        ((89, 99, 105), (238, 230, 208)), ((70, 39, 48), (225, 157, 157)),
    ]
    top, bottom = palettes[(index - 1) % len(palettes)]
    yy, xx = np.mgrid[0:h, 0:w]
    mix = (yy / h)[..., None]
    arr = np.array(top)[None, None, :] * (1 - mix) + np.array(bottom)[None, None, :] * mix
    noise = rng.normal(0, 3.0, (h, w, 1))
    arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
    im = Image.fromarray(arr, "RGB")
    d = ImageDraw.Draw(im, "RGBA")

    sun_x = int(w * (0.25 + 0.5 * rng.random()))
    sun_y = int(h * (0.25 + 0.2 * rng.random()))
    r = 55 + index * 3
    d.ellipse((sun_x-r, sun_y-r, sun_x+r, sun_y+r), fill=(255, 241, 208, 120))
    # Abstract hills/architecture make each card visually distinct without using stock photos.
    for layer in range(3):
        base = int(h * (0.58 + layer * 0.12))
        points = [(0, h)]
        for x in range(0, w + 60, 60):
            y = base + int(math.sin(x / 170 + index + layer) * 35 + rng.normal(0, 8))
            points.append((x, y))
        points.append((w, h))
        shade = 24 + layer * 18
        d.polygon(points, fill=(shade, shade + 8, shade + 18, 80 + layer * 35))
    if index % 3 == 0:
        # Window-like memory blocks.
        for k in range(4):
            x = 100 + k * 170
            d.rounded_rectangle((x, 170, x + 105, 390), radius=4, fill=(20, 24, 34, 100), outline=(240, 230, 200, 90), width=4)
    # Two simple figures as a generic "memory" motif.
    if index % 2:
        for cx, color, scale in [(410, (20, 24, 32, 210), 1.0), (485, (238, 226, 202, 210), 0.86)]:
            d.ellipse((cx-22*scale, 390, cx+22*scale, 434), fill=color)
            d.rounded_rectangle((cx-34*scale, 430, cx+34*scale, 565), radius=24, fill=color)

    d.rounded_rectangle((24, 22, 320, 82), radius=8, fill=(0, 0, 0, 70))
    d.text((44, 34), f"MEMORY {index:02d}", font=font(30), fill=(255, 255, 255, 225))
    d.text((44, h - 62), "PLACEHOLDER / 非真实照片", font=font(22), fill=(255, 255, 255, 200))
    im.save(path, quality=92)


def score(path: Path, duration: float = 19.2, sr: int = 48000) -> None:
    n = int(duration * sr)
    t = np.arange(n) / sr
    mix = np.zeros((n, 2), dtype=np.float64)
    chords = [
        (0.0, [220.0, 261.63, 329.63]),
        (4.0, [196.0, 246.94, 293.66]),
        (7.0, [174.61, 220.0, 261.63]),
        (11.0, [164.81, 196.0, 246.94]),
        (14.3, [146.83, 174.61, 220.0]),
        (16.0, [130.81, 164.81, 196.0]),
        (18.2, [130.81, 196.0, 261.63]),
    ]
    for start, freqs in chords:
        start_i = int(start * sr)
        end_i = min(n, int((start + 4.4) * sr))
        tt = np.arange(end_i - start_i) / sr
        env = np.minimum(tt / 0.8, 1) * np.minimum((4.4 - tt) / 1.1, 1)
        env = np.clip(env, 0, 1) ** 1.4
        for j, f in enumerate(freqs):
            tone = (np.sin(2*np.pi*f*tt + j*0.4) * 0.035
                    + np.sin(2*np.pi*f*2.002*tt) * 0.009)
            mix[start_i:end_i, 0] += tone * env
            mix[start_i:end_i, 1] += tone * env * (0.92 if j == 1 else 1.0)

    # Soft pulse at title changes and the main transition.
    for at in [1.15, 4.02, 5.55, 6.72, 10.4, 14.3, 16.0]:
        length = 0.55
        i0 = int(at * sr)
        nn = min(n - i0, int(length * sr))
        tt = np.arange(nn) / sr
        env = np.exp(-tt * 8)
        low = np.sin(2*np.pi*(72*tt - 18*tt*tt/length)) * env * 0.11
        noise = np.random.default_rng(int(at*100)).normal(0, 1, nn)
        whoosh = noise * np.exp(-((tt - 0.16) / 0.11) ** 2) * 0.025
        mix[i0:i0+nn, 0] += low + whoosh
        mix[i0:i0+nn, 1] += low * 0.96 + whoosh * 0.9

    fade_in = np.clip(t / 0.35, 0, 1)
    fade_out = np.clip((duration - t) / 1.0, 0, 1)
    mix *= (fade_in * fade_out)[:, None]
    mix = np.tanh(mix * 1.35) * 0.8
    pcm = (np.clip(mix, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def main() -> None:
    person(PHOTOS / "person_light.png", (105, 101, 96), (205, 174, 151))
    person(PHOTOS / "person_dark.png", (28, 32, 41), (198, 166, 145))
    for i in range(1, 17):
        memory(PHOTOS / f"memory_{i:02d}.jpg", i)
    score(AUDIO / "placeholder_score.wav")
    print(f"Generated 18 placeholder images and score under {ROOT / 'assets'}")


if __name__ == "__main__":
    main()
