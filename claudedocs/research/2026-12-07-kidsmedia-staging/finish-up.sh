#!/usr/bin/env bash
# usage: finish-up.sh <pid> [<pid> ...]
# Waits (deadline 10 h) for all given pids to exit, then: fetch posters for new titles, embed pass #2.
# Progress: reports/.progress/finish-up.json (stage name + elapsed).
set -uo pipefail
cd /tmp/kidsmedia-ipadify
PROG=reports/.progress; mkdir -p "$PROG"
stage() { printf '{"job":"finish-up","stage":"%s","elapsed_s":%d}\n' "$1" "$SECONDS" | tee -a "$PROG/finish-up.jsonl" > "$PROG/finish-up.json"; }
stage waiting
for pid in "$@"; do
  while kill -0 "$pid" 2>/dev/null && [ "$SECONDS" -lt 36000 ]; do sleep 30; done
done
stage fetch-art
python3 -I fetch-art.py
stage embed-art
./embed-art.sh
stage done
echo "FINISH-UP COMPLETE elapsed=${SECONDS}s"
