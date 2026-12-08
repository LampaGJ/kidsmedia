#!/usr/bin/env bash
# Replace the embedded poster in every file of the named titles, by stream copy (no re-encode).
# embed-art.sh skips files that already carry art, so a corrected poster needs this forced pass.
# The new poster comes from the artwork store (captured by poster-overrides.py); old art is dropped
# because only video stream 0 and the audio are mapped. Tmp file, then atomic rename, mtime kept.
# Usage: ROOT=<library root> replace-art.sh "TV Shows/Bluey" "Movies/The Lion King"
#   ROOT defaults to /Volumes/Media/KidsMedia/Videos; use ROOT=/Volumes/KidsMedia to fix the T7 in place.
set -uo pipefail
ROOT=${ROOT:-/Volumes/Media/KidsMedia/Videos}
ART=/Volumes/Media/KidsMedia/artwork
PROG=/tmp/kidsmedia-ipadify/reports/.progress; JOB=replace-art; mkdir -p "$PROG"
[ $# -ge 1 ] || { echo "usage: $0 <Section/Title> ..."; exit 2; }
FILES=()
for t in "$@"; do
  [ -s "$ART/$t.jpg" ] || { echo "NOART $t"; exit 3; }
  while IFS= read -r f; do FILES+=("$t|$f"); done < <(find "$ROOT/$t" -type f \( -iname '*.mp4' -o -iname '*.m4v' \) ! -name '._*' ! -name '*.tmp.mp4' ! -name '*.part.mp4' | sort)
done
total=${#FILES[@]}; n=0; ok=0; fail=0; start=$(date +%s)
emit() { printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"ok":%d,"failed":%d}\n' \
  "$(date +%s)" "$JOB" "$n" "$total" $((100*n/(total>0?total:1))) "$ok" "$fail" | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"; }
for item in "${FILES[@]}"; do
  t="${item%%|*}"; f="${item#*|}"; n=$((n+1))
  tmp="${f%.*}.art.tmp.mp4"
  if ffmpeg -v error -nostdin -y -i "$f" -i "$ART/$t.jpg" -map 0:v:0 -map '0:a?' -map 1:v -c copy \
       -disposition:v:1 attached_pic -movflags +faststart "$tmp" && [ -s "$tmp" ]; then
    touch -r "$f" "$tmp"; mv -f "$tmp" "$f"; ok=$((ok+1))
  else
    rm -f "$tmp"; fail=$((fail+1)); echo "FAILED $f"
  fi
  [ $((n % 5)) -eq 0 ] && emit
done
emit
echo "SUMMARY total=$total replaced=$ok failed=$fail elapsed=$(( $(date +%s)-start ))s root=$ROOT"
