#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
NAME="${1:-animatic}"
export NAME
FPS="${FPS:-15}"
export FPS
OUT="${OUT:-out/${NAME}.mp4}"
FRAME_DIR="out/${NAME}"
AUDIO_PRESET="${AUDIO:-}"
eval "$(python3 - <<'PY'
import json, shlex
t=json.load(open('config/timeline.json')); a=t.get('audio',{})
d=float(t['output']['duration']); v=float(a.get('volume',1)); fi=float(a.get('fadeIn',0)); fo=float(a.get('fadeOut',0))
f=[f'volume={v:g}']
if fi>0: f.append(f'afade=t=in:st=0:d={fi:g}')
if fo>0: f.append(f'afade=t=out:st={max(0,d-fo):.3f}:d={fo:g}')
f.append('loudnorm=I=-16:TP=-1.5:LRA=9')
print('DURATION='+shlex.quote(str(d)))
print('AUDIO='+shlex.quote(a.get('src','assets/audio/placeholder_score.wav')))
print('AUDIO_FILTER='+shlex.quote(','.join(f)))
PY
)"
if [ -n "$AUDIO_PRESET" ]; then AUDIO="$AUDIO_PRESET"; fi
if [ ! -d "$FRAME_DIR" ]; then echo "Missing $FRAME_DIR" >&2; exit 1; fi
if [ ! -f "$AUDIO" ]; then echo "Missing audio $AUDIO" >&2; exit 1; fi
read -r EXPECTED ACTUAL < <(python3 - <<'PY'
import json,os
from pathlib import Path
t=json.load(open('config/timeline.json')); fps=float(os.environ['FPS'])
expected=round(float(t['output']['duration'])*fps)
actual=len(list(Path('out',os.environ['NAME']).glob('f_*.jpg')))
print(expected,actual)
PY
)
if [ "$EXPECTED" -ne "$ACTUAL" ]; then echo "Frame count mismatch expected=$EXPECTED actual=$ACTUAL" >&2; exit 1; fi
ffmpeg -y -hide_banner -loglevel warning -framerate "$FPS" -start_number 0 -i "$FRAME_DIR/f_%05d.jpg" \
  -i "$AUDIO" -map 0:v:0 -map 1:a:0 -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p \
  -c:a aac -b:a 160k -ar 48000 -ac 2 -af "$AUDIO_FILTER" -t "$DURATION" -movflags +faststart "$OUT"
ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels -of json "$OUT"
