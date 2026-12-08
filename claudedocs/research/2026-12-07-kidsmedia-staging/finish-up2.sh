#!/usr/bin/env bash
# Final pass after the Simpsons, Star Trek, classics and Shrek jobs: posters, embeds, sync to the T7, web data.
# usage: finish-up2.sh <pid>...   (waits for each pid to exit; 12 h deadline)
#  1 fetch-art.py            posters for the new titles (staging + overflow roots)
#  2 embed-art.sh            embed into staging, then into the overflow root (VID=...)
#  3 rsync staging -> T7, rsync overflow -> T7   (exFAT flags; no --delete)
#  4 tools/build-site.py     rebuild library.json + thumbnails on the T7
set -uo pipefail
cd /tmp/kidsmedia-ipadify
PROG=/tmp/kidsmedia-ipadify/reports/.progress; JOB=finish-up2; mkdir -p "$PROG"
step=0; total=4
emit() { printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"current":"%s"}\n' "$(date +%s)" "$JOB" "$step" "$total" $((100*step/total)) "$1" | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"; }
emit "waiting"
for p in "$@"; do while kill -0 "$p" 2>/dev/null && [ $SECONDS -lt 43200 ]; do sleep 20; done; done
echo "== all waited, $SECONDS s"
emit "posters"; python3 -I fetch-art.py 2>&1 | tail -25; step=1
emit "embed"; ./embed-art.sh 2>&1 | tail -3; VID=/Volumes/Process/KidsMedia-overflow/Videos ./embed-art.sh 2>&1 | tail -3; step=2
emit "sync"
EXC=(--exclude=".DS_Store" --exclude="._*" --exclude="*.jsonl" --exclude="*.part.mp4" --exclude="*.tmp.mp4")
rsync -rt --no-perms --no-owner --no-group "${EXC[@]}" /Volumes/Media/KidsMedia/Videos/ /Volumes/KidsMedia/ 2>&1 | tail -3; echo "rsync-staging-exit=${PIPESTATUS[0]}"
rsync -rt --no-perms --no-owner --no-group "${EXC[@]}" /Volumes/Process/KidsMedia-overflow/Videos/ /Volumes/KidsMedia/ 2>&1 | tail -3; echo "rsync-overflow-exit=${PIPESTATUS[0]}"
step=3; emit "web-data"
(cd "/Volumes/Local Files/Projects/kidsmedia" && python3 -I tools/build-site.py /Volumes/KidsMedia --artwork /Volumes/Media/KidsMedia/artwork 2>&1 | tail -3)
step=4; emit "complete"; echo "FINISH-UP2 COMPLETE elapsed=${SECONDS}s"
