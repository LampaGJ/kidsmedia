#!/usr/bin/env bash
# Embed poster art (captured by fetch-art.py) into every staged mp4 that lacks an attached picture,
# and set a clean movie title tag. Stream copy only (no re-encode); tmp file then atomic rename.
# Idempotent: files that already carry attached_pic are skipped. Skips .part.mp4 and files modified
# in the last 120 s (still being written by ipadify / rips-encode).
set -uo pipefail
VID=${VID:-/Volumes/Media/KidsMedia/Videos}
ART=/Volumes/Media/KidsMedia/artwork
PROG=/tmp/kidsmedia-ipadify/reports/.progress; JOB=embed-art; mkdir -p "$PROG"
DRY=${DRY:-0}

mapfile -t FILES < <(find "$VID" -type f \( -iname '*.mp4' -o -iname '*.m4v' \) ! -name '._*' ! -name '*.part.mp4' | sort)
total=${#FILES[@]}; n=0; ok=0; skip=0; noart=0; fail=0; start=$(date +%s)

emit() { printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"ok":%d,"skipped":%d,"noart":%d,"failed":%d}\n' \
  "$(date +%s)" "$JOB" "$n" "$total" $((100*n/total)) "$ok" "$skip" "$noart" "$fail" | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"; }

for f in "${FILES[@]}"; do
  n=$((n+1))
  rel="${f#$VID/}"; sect="${rel%%/*}"; rest="${rel#*/}"; title_dir="${rest%%/*}"
  if ffprobe -v error -show_entries stream_disposition=attached_pic -of csv=p=0 "$f" | grep -q '^1'; then skip=$((skip+1)); continue; fi
  if [ $(( $(date +%s) - $(stat -f %m "$f") )) -lt 120 ]; then skip=$((skip+1)); echo "BUSY   $rel"; continue; fi
  art="$ART/$sect/$title_dir.jpg"
  if [ ! -s "$art" ]; then noart=$((noart+1)); echo "NOART  $rel"; continue; fi
  meta=()
  if [ "$sect" = "Movies" ]; then
    clean=$(printf '%s' "$title_dir" | sed -E 's/ \((19|20)[0-9]{2}\)$//; s/_ /: /; s/_$/./')
    meta+=(-metadata "title=$clean")
    yr=$(printf '%s' "$title_dir" | sed -nE 's/.*\(((19|20)[0-9]{2})\)$/\1/p'); [ -n "$yr" ] && meta+=(-metadata "date=$yr")
  fi
  if [ "$DRY" = 1 ]; then echo "DRY    $rel <- $(basename "$art") ${meta[*]:-}"; continue; fi
  tmp="${f%.*}.art.tmp.mp4"
  if ffmpeg -v error -nostdin -y -i "$f" -i "$art" -map 0:v:0 -map '0:a?' -map 1:v -c copy \
       -disposition:v:1 attached_pic "${meta[@]}" -movflags +faststart "$tmp" && [ -s "$tmp" ]; then
    touch -r "$f" "$tmp"; mv -f "$tmp" "$f"; ok=$((ok+1))
  else
    rm -f "$tmp"; fail=$((fail+1)); echo "FAILED $rel"
  fi
  [ $((n % 10)) -eq 0 ] && emit
done
emit
echo "SUMMARY total=$total embedded=$ok already_had_art_or_busy=$skip no_poster=$noart failed=$fail elapsed=$(( $(date +%s)-start ))s"
