#!/usr/bin/env bash
# Live dev server for the web UI: serves the repo's web/ folder as it is on disk (every edit shows on reload),
# with the same library data the Pi serves and the media from the staging and overflow folders.
#
#   tools/dev-live.sh start     start it (port 8199, open to the LAN) and print the URLs
#   tools/dev-live.sh stop      stop it
#   tools/dev-live.sh status    is it running, and which build id does it serve
#
# It serves whatever is in web/ right now, including edits that are not committed or tested yet. To judge a
# finished build, use the Pi (http://kidsmedia.local), which only ever gets a committed sha.
# It uses its own state service (port 8182, data in /tmp/kidsmedia-state-live), so favourites and recents made here
# do not touch the Pi's. Motion sensors and the camera need https: use https://kidsmedia.local for those.
#
# Env overrides: DEV_PORT, DEV_DATA (dir with library.json and art/), DEV_STATE_PORT.
#
# @pocTriage: dev-only launcher, no data transformation.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${DEV_PORT:-8199}"
DATA="${DEV_DATA:-/tmp/kidsmedia-web-build2}"
STATE_PORT="${DEV_STATE_PORT:-8182}"
STATE_DIR=/tmp/kidsmedia-state-live
MEDIA=/tmp/kidsmedia-media-live
PIDFILE=/tmp/kidsmedia-dev-live.pid
LOG=/tmp/kidsmedia-dev-live.log
ROOTS=("/Volumes/Media/KidsMedia/Videos" "/Volumes/Process/KidsMedia-overflow/Videos")

lan_ip() { ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo 127.0.0.1; }
running() { [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; }

# One media root made of symlinks, so the staging folder and the overflow folder (Star Trek TNG) read as one library,
# like the T7 on the Pi.
build_media() {
  rm -rf "$MEDIA"; mkdir -p "$MEDIA"
  for root in "${ROOTS[@]}"; do
    [ -d "$root" ] || { echo "note: $root is not mounted, its titles will not play" >&2; continue; }
    for top in "$root"/*/; do
      name="$(basename "$top")"
      mkdir -p "$MEDIA/$name"
      for item in "$top"*; do
        [ -e "$item" ] || continue
        ln -sfn "$item" "$MEDIA/$name/$(basename "$item")"
      done
    done
  done
}

case "${1:-status}" in
  start)
    if running; then echo "already running (pid $(cat "$PIDFILE"))"; else
      [ -f "$DATA/library.json" ] || { echo "no library.json in $DATA (set DEV_DATA)" >&2; exit 1; }
      build_media
      # The state service serves the setup profile from <web root>/ca/ (the live web/ folder here).
      export KIDSMEDIA_WEB_ROOT="$REPO/web"
      nohup python3 -I "$REPO/tools/dev-server.py" --data "$DATA" --media "$MEDIA" --web "$REPO/web" \
        --port "$PORT" --host 0.0.0.0 --state-port "$STATE_PORT" --state-dir "$STATE_DIR" >"$LOG" 2>&1 &
      echo $! >"$PIDFILE"
      sleep 2
      running || { echo "failed to start, see $LOG" >&2; tail -5 "$LOG" >&2; exit 1; }
    fi
    echo "live dev server: http://$(lan_ip):$PORT/  (this Mac: http://127.0.0.1:$PORT/)"
    ;;
  stop)
    if running; then kill "$(cat "$PIDFILE")"; rm -f "$PIDFILE"; echo stopped; else echo "not running"; fi
    # dev-server.py starts the state service as a child and does not stop it: end the one on our own state port too,
    # or the next start cannot bind it and keeps serving the old code.
    lsof -nP -tiTCP:"$STATE_PORT" -sTCP:LISTEN 2>/dev/null | xargs -r kill 2>/dev/null || true
    ;;
  status)
    if running; then
      echo "running, pid $(cat "$PIDFILE"), http://$(lan_ip):$PORT/"
      echo "serves build: $(curl -s -m5 "http://127.0.0.1:$PORT/" | grep -o 'b=[0-9.]*' | sort -u | tr '\n' ' ')"
    else echo "not running"; fi
    ;;
  *) echo "usage: $0 start|stop|status" >&2; exit 2 ;;
esac
