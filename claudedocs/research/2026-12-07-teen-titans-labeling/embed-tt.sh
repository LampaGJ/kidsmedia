#!/usr/bin/env bash
# Embed the captured Teen Titans poster into Teen Titans mp4s only (stream copy). Same ffmpeg approach as
# /tmp/kidsmedia-ipadify/embed-art.sh; scoped to the Teen Titans dir. Skips files that already have attached_pic.
# Also sets the per-episode iTunes TV tags from the OUTPUT filename ("Teen Titans - S01E03 - Title.mp4"), because ipadify derives tags
# from the resolved source stem (B1_t02) when the input is a symlink, so its own tags are wrong for this tree.
# Progress: progress/embed-tt.json
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="/Volumes/Media/KidsMedia/Videos/TV Shows/Teen Titans"
ART="/Volumes/Media/KidsMedia/artwork/TV Shows/Teen Titans.jpg"
mkdir -p "$HERE/progress"
mapfile -t FILES < <(find "$DIR" -type f -name '*.mp4' ! -name '._*' ! -name '*.part.mp4' ! -name '*.art.tmp.mp4' | sort)
total=${#FILES[@]}; n=0; ok=0; skip=0; fail=0
for f in "${FILES[@]}"; do
  n=$((n+1))
  b="$(basename "$f" .mp4)"
  if [[ ! "$b" =~ ^Teen\ Titans\ -\ S([0-9]+)E([0-9]+)\ -\ (.+)$ ]]; then echo "BADNAME $f"; fail=$((fail+1)); continue; fi
  sn=$((10#${BASH_REMATCH[1]})); en=$((10#${BASH_REMATCH[2]})); ttl="${BASH_REMATCH[3]}"
  have_art=$(ffprobe -v error -show_entries stream_disposition=attached_pic -of csv=p=0 "$f" | grep -c '^1')
  have_show=$(ffprobe -v error -show_entries format_tags=show -of csv=p=0 "$f")
  if [[ "$have_art" -ge 1 && -n "$have_show" ]]; then skip=$((skip+1)); else
    tmp="${f%.*}.art.tmp.mp4"
    if ffmpeg -v error -nostdin -y -i "$f" -i "$ART" -map 0:v:0 -map '0:a?' -map 1:v -c copy -disposition:v:1 attached_pic \
         -metadata "title=$ttl" -metadata "show=Teen Titans" -metadata "season_number=$sn" -metadata "episode_sort=$en" \
         -metadata "episode_id=S$(printf %02d $sn)E$(printf %02d $en)" -metadata media_type=10 -movflags +faststart "$tmp" && [ -s "$tmp" ]; then
      touch -r "$f" "$tmp"; command mv -f "$tmp" "$f"; ok=$((ok+1))
    else command rm -f "$tmp"; fail=$((fail+1)); echo "FAILED $f"; fi
  fi
  printf '{"job":"embed-tt","done":%d,"total":%d,"embedded":%d,"skipped":%d,"failed":%d}\n' "$n" "$total" "$ok" "$skip" "$fail" > "$HERE/progress/embed-tt.json"
done
echo "SUMMARY total=$total embedded=$ok already=$skip failed=$fail"
