#!/usr/bin/env python3
"""Original labelled placeholder art and a procedural temp score.

These are generated media and ignored by Git. Run before a no-user-material smoke test.
"""
from __future__ import annotations

import math
import wave
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
PHOTOS = ROOT / "assets/photos"
AUDIO = ROOT / "assets/audio"
FONT_SC = "/usr/share/fonts/opentype/noto-cjk-otf/NotoSansCJKsc-Regular.otf"
FONT = FONT_SC if Path(FONT_SC).exists() else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def person(path: Path, coat, face):
    s = 2
    im = Image.new("RGBA", (900*s, 1300*s), (0, 0, 0, 0))
    shadow = Image.new("RGBA", im.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.ellipse(tuple(v*s for v in (170, 1160, 740, 1300)), fill=(0, 0, 20, 70))
    im.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(28*s)))
    d = ImageDraw.Draw(im)
    box = lambda values: tuple(v*s for v in values)
    d.rounded_rectangle(box((390, 410, 510, 590)), radius=45*s, fill=face)
    d.ellipse(box((315, 145, 585, 485)), fill=face)
    d.ellipse(box((300, 115, 600, 390)), fill=(24, 27, 34, 255))
    d.polygon([(310*s,300*s),(330*s,170*s),(420*s,120*s),(565*s,160*s),(600*s,305*s),
               (555*s,255*s),(520*s,320*s),(475*s,235*s),(420*s,315*s),(380*s,230*s),
               (340*s,330*s)], fill=(24,27,34,255))
    d.line(box((385,325,410,325)), fill=(70,57,52,180), width=4*s)
    d.line(box((492,325,517,325)), fill=(70,57,52,180), width=4*s)
    d.polygon([(350*s,520*s),(450*s,490*s),(550*s,520*s),(610*s,1300*s),(285*s,1300*s)], fill=(17,19,25,255))
    d.rounded_rectangle(box((385,475,520,635)), radius=42*s, fill=(13,15,20,255))
    d.polygon([(295*s,540*s),(380*s,500*s),(438*s,610*s),(390*s,850*s),(325*s,1040*s),
               (230*s,1300*s),(105*s,1300*s),(185*s,760*s)], fill=coat)
    d.polygon([(550*s,510*s),(640*s,555*s),(710*s,800*s),(790*s,1300*s),(665*s,1300*s),
               (570*s,1030*s),(510*s,810*s),(492*s,615*s)], fill=coat)
    d.polygon([(375*s,525*s),(438*s,610*s),(390*s,790*s),(340*s,590*s)], fill=(44,48,58,255))
    d.polygon([(523*s,525*s),(492*s,615*s),(548*s,790*s),(590*s,590*s)], fill=(37,41,50,255))
    d.ellipse(box((245,625,355,745)), fill=face)
    d.ellipse(box((610,760,700,865)), fill=face)
    im.resize((900,1300), Image.Resampling.LANCZOS).save(path)


def memory(path: Path, i: int):
    w, h = 900, 650
    random = np.random.default_rng(1000+i)
    palettes = [((33,67,120),(224,177,139)), ((30,83,91),(218,211,167)),
                ((74,52,99),(234,164,142)), ((52,74,58),(207,218,170)),
                ((105,70,55),(239,205,159)), ((38,48,79),(157,188,220))]
    top, bottom = palettes[(i-1)%len(palettes)]
    yy, _ = np.mgrid[0:h, 0:w]
    mix = (yy/h)[...,None]
    arr = np.array(top)[None,None,:]*(1-mix)+np.array(bottom)[None,None,:]*mix
    arr = np.clip(arr+random.normal(0,3,(h,w,1)),0,255).astype(np.uint8)
    im = Image.fromarray(arr, "RGB")
    d = ImageDraw.Draw(im, "RGBA")
    sx, sy = int(w*(.25+.5*random.random())), int(h*(.25+.2*random.random()))
    r = 55+i*3
    d.ellipse((sx-r,sy-r,sx+r,sy+r), fill=(255,241,208,120))
    for layer in range(3):
        base = int(h*(.58+layer*.12))
        points = [(0,h)]
        for x in range(0,w+60,60):
            points.append((x,base+int(math.sin(x/170+i+layer)*35+random.normal(0,8))))
        points.append((w,h))
        shade = 24+layer*18
        d.polygon(points, fill=(shade,shade+8,shade+18,80+layer*35))
    d.rounded_rectangle((24,22,360,82), radius=8, fill=(0,0,0,70))
    d.text((44,34), f"MEMORY {i:02d}", font=ImageFont.truetype(FONT,30), fill=(255,255,255,225))
    d.text((44,h-62), "PLACEHOLDER / 非真实照片", font=ImageFont.truetype(FONT,22), fill=(255,255,255,200))
    im.save(path, quality=92)


def score(path: Path, duration=19.2, sr=48000):
    n = int(duration*sr)
    t = np.arange(n)/sr
    mix = np.zeros((n,2))
    chords = [(0,[220,261.63,329.63]),(4,[196,246.94,293.66]),(7,[174.61,220,261.63]),
              (11,[164.81,196,246.94]),(14.3,[146.83,174.61,220]),(16,[130.81,164.81,196]),
              (18.2,[130.81,196,261.63])]
    for start, freqs in chords:
        i0, i1 = int(start*sr), min(n,int((start+4.4)*sr))
        tt = np.arange(i1-i0)/sr
        env = np.clip(np.minimum(tt/.8,(4.4-tt)/1.1),0,1)**1.4
        for j,f in enumerate(freqs):
            tone = np.sin(2*np.pi*f*tt+j*.4)*.035+np.sin(2*np.pi*f*2.002*tt)*.009
            mix[i0:i1,0] += tone*env
            mix[i0:i1,1] += tone*env*(.92 if j==1 else 1)
    for at in [1.15,4.02,5.55,6.72,10.4,14.3,16]:
        i0, nn = int(at*sr), min(n-int(at*sr),int(.55*sr))
        tt = np.arange(nn)/sr
        env = np.exp(-tt*8)
        low = np.sin(2*np.pi*(72*tt-18*tt*tt/.55))*env*.11
        noise = np.random.default_rng(int(at*100)).normal(0,1,nn)
        whoosh = noise*np.exp(-((tt-.16)/.11)**2)*.025
        mix[i0:i0+nn,0] += low+whoosh
        mix[i0:i0+nn,1] += low*.96+whoosh*.9
    mix *= (np.clip(t/.35,0,1)*np.clip((duration-t)/1,0,1))[:,None]
    pcm = (np.clip(np.tanh(mix*1.35)*.8,-1,1)*32767).astype("<i2")
    with wave.open(str(path),"wb") as wf:
        wf.setnchannels(2); wf.setsampwidth(2); wf.setframerate(sr); wf.writeframes(pcm.tobytes())


def main():
    PHOTOS.mkdir(parents=True,exist_ok=True); AUDIO.mkdir(parents=True,exist_ok=True)
    person(PHOTOS/"person_light.png",(105,101,96),(205,174,151))
    person(PHOTOS/"person_dark.png",(28,32,41),(198,166,145))
    for i in range(1,17): memory(PHOTOS/f"memory_{i:02d}.jpg",i)
    score(AUDIO/"placeholder_score.wav")
    print("Generated 18 labelled placeholder images and procedural score")


if __name__ == "__main__":
    main()
