#!/bin/bash
# Regenerates store-screenshots/ with the real Even Hub simulator.
# Needs Linux with xvfb-run and WebKitGTK (apt-get install xvfb libwebkit2gtk-4.1-0).
# scene.js is injected into a copy of the build only; it feeds synthetic
# chord/note audio through the SDK hook so each mode has something to show.
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WORK=$(mktemp -d)
SIM="$ROOT/node_modules/@evenrealities/sim-linux-x64/bin/evenhub-simulator"
PORT=9898
cd "$ROOT" && npm run build >/dev/null
cp -r dist "$WORK/site" && cp scripts/screenshots/scene.js "$WORK/site/"
sed -i 's#</body>#<script src="./scene.js"></script></body>#' "$WORK/site/index.html"
python3 -m http.server 4180 -d "$WORK/site" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null; pkill -f evenhub-simulator || true' EXIT
mkdir -p "$ROOT/store-screenshots"

shoot() { # scene, then tag=filename pairs
  local scene=$1; shift
  xvfb-run -a -s "-screen 0 1600x1000x24" "$SIM" "http://127.0.0.1:4180/index.html?scene=$scene" --automation-port $PORT >/dev/null 2>&1 &
  for i in $(seq 60); do curl -s 127.0.0.1:$PORT/api/ping >/dev/null && break; sleep 1; done
  for pair in "$@"; do
    tag=${pair%%=*}; file=${pair#*=}
    for i in $(seq 600); do curl -s 127.0.0.1:$PORT/api/console | grep -q "READY $tag" && break; sleep 0.2; done
    curl -s 127.0.0.1:$PORT/api/screenshot/glasses -o "$ROOT/store-screenshots/$file.png"
    echo "saved $file.png"
  done
  pkill -f evenhub-simulator || true; sleep 1
}

shoot scales scales=1-scales-am-pentatonic locked=6-scales-key-locked
shoot song song=2-song-now-next
shoot triads triads=3-triad-workout
shoot notes notes-ask=4-note-trainer notes-yes=5-note-trainer-correct
shoot circle circle=10-circle-of-fifths
shoot voice voice-nearest=7-voice-leading-nearest voice-spot=8-voice-leading-stay voice-guide=9-voice-leading-guide-tones
