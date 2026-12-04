#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NAME="${1:-animatic}"
export NAME
FPS="${FPS:-15}"
export FPS
WIDTH="${WIDTH:-480}"
HEIGHT="${HEIGHT:-360}"
AUDIO_PRESET="${AUDIO:-}"
OUT="${OUT:-out/${NAME}.mp4}"
FRAME_DIR="out/${NAME}"
eval "$(python3 - <<'PY'
import json, shlex
t = json.load(open('config/timeline.json'))
a = t.get('audio', {})
duration = float(t['output']['duration'])
volume = float(a.get('volume', 1))
fade_in = float(a.get('fadeIn', 0))
fade_out = float(a.get('fadeOut', 0))
filters = [f'volume={volume:g}']
if fade_in > 0:
    filters.append(f'afade=t=in:st=0:d={fade_in:g}')
if fade_out > 0:
    filters.append(f'afade=t=out:st={max(0, duration-fade_out):.3f}:d={fade_out:g}')
filters.append('loudnorm=I=-16:TP=-1.5:LRA=9')
print('DURATION=' + shlex.quote(str(duration)))
print('AUDIO=' + shlex.quote(a.get('src', 'assets/audio/placeholder_score.wav')))
print('AUDIO_FILTER=' + shlex.quote(','.join(filters)))
PY
)"
if [ -n "$AUDIO_PRESET" ]; then AUDIO="$AUDIO_PRESET"; fi
if [ -n "${AUDIO_OVERRIDE:-}" ]; then AUDIO="$AUDIO_OVERRIDE"; fi

if [ ! -d "$FRAME_DIR" ]; then
  echo "Missing frame directory: $FRAME_DIR" >&2
  exit 1
fi
if [ ! -f "$AUDIO" ]; then
  echo "Missing audio file: $AUDIO" >&2
  exit 1
fi
FRAME_COUNTS="$(python3 - <<'PY'
import json
from pathlib import Path
t = json.load(open('config/timeline.json'))
fps = float(__import__('os').environ.get('FPS', '15'))
expected = round(float(t['output']['duration']) * fps)
actual = len(list(Path('out', __import__('os').environ.get('NAME', 'animatic')).glob('f_*.jpg')))
print(expected, actual)
PY
)"
EXPECTED_FRAMES="${FRAME_COUNTS%% *}"
ACTUAL_FRAMES="${FRAME_COUNTS##* }"
if [ "$ACTUAL_FRAMES" -ne "$EXPECTED_FRAMES" ]; then
  echo "Frame count mismatch: expected $EXPECTED_FRAMES, found $ACTUAL_FRAMES in $FRAME_DIR" >&2
  exit 1
fi

ffmpeg -y -hide_banner -loglevel warning \
  -framerate "$FPS" -start_number 0 -i "$FRAME_DIR/f_%05d.jpg" \
  -i "$AUDIO" \
  -map 0:v:0 -map 1:a:0 \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p \
  -c:a aac -b:a 160k -ar 48000 -ac 2 \
  -af "$AUDIO_FILTER" \
  -t "$DURATION" -movflags +faststart "$OUT"

ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels -of json "$OUT"
echo "Encoded $OUT"
