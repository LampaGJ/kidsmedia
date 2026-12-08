#!/usr/bin/env bash
# Re-encode disc rips to the KidsMedia library norm (1080p h264 6000k, AAC 160k stereo).
# Same ffmpeg arguments as ipadify's encode branch (~/Scripts/ipadify decide()/convert()),
# which stream-copies h264 8-bit and so would keep these 30-44 Mbps remuxes at 20-30 GB.
# Resumable: existing non-empty outputs are skipped; writes to .part.mp4 then renames.
set -uo pipefail
RIPS=/Volumes/Media/Rips
OUT=/Volumes/Media/KidsMedia/Videos/Movies
WORK=/tmp/kidsmedia-ipadify
PROG=$WORK/reports/.progress   # progress.mjs contract: <job>.json snapshot + <job>.jsonl history
JOB=rips-encode
mkdir -p "$PROG"

# dir | main-feature glob inside dir | clean title
JOBS=(
"ALADDIN_DIAMOND_EDITION|*_t08.mkv|Aladdin (1992)"
"CINDERELLA|*_t00.mkv|Cinderella (1950)"
"DUMBO_US|*_t03.mkv|Dumbo (1941)"
"FERNGULLY_THE_LAST_RAINFOREST|*_t00.mkv|FernGully The Last Rainforest (1992)"
"FROZEN|*_t00.mkv|Frozen (2013)"
"FROZEN_II|*_t00.mkv|Frozen II (2019)"
"LIGHTYEAR|*_t04.mkv|Lightyear (2022)"
"LILO_AND_STITCH_2025|*_t00.mkv|Lilo & Stitch (2025)"
"MUPPET_MOVIE_NEARLY_35TH_ANNIV|*_t00.mkv|The Muppet Movie (1979)"
"THE_LEGEND_OF_OCHI|*_t00.mkv|The Legend of Ochi (2025)"
)
total=${#JOBS[@]}; done_n=0; ok=0; skipped=0; failed=0; start=$(date +%s)

emit() { # emit <current title>
  local now pct
  now=$(date +%s); pct=$(( 100 * done_n / total ))
  printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"ok":%d,"skipped":%d,"failed":%d,"current":"%s"}\n' \
    "$now" "$JOB" "$done_n" "$total" "$pct" "$ok" "$skipped" "$failed" "$1" | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"
}

for spec in "${JOBS[@]}"; do
  IFS='|' read -r dir glob title <<< "$spec"
  src=$(compgen -G "$RIPS/$dir/$glob" | head -1 || true)
  dest="$OUT/$title/$title (1080p HD).mp4"
  emit "$title"
  if [[ -z "$src" ]]; then echo "FAILED  no source for $dir/$glob"; failed=$((failed+1)); done_n=$((done_n+1)); continue; fi
  if [[ -s "$dest" ]]; then echo "SKIP    $title"; skipped=$((skipped+1)); done_n=$((done_n+1)); continue; fi
  # first English audio stream (position among audio streams), else first audio
  apos=$(ffprobe -v error -select_streams a -show_entries stream=index:stream_tags=language -of csv=p=0 "$src" \
         | awk -F, 'tolower($2) ~ /^en/ {print NR-1; exit}')
  apos=${apos:-0}
  mkdir -p "$(dirname "$dest")"; tmp="${dest%.mp4}.part.mp4"
  echo "ENCODE  $title  (audio a:$apos)  <- $(basename "$src")"
  if ffmpeg -hide_banner -loglevel error -nostdin -y -i "$src" \
       -map 0:v:0 -map "0:a:$apos" -sn -dn \
       -c:v h264_videotoolbox -b:v 6000k -pix_fmt yuv420p \
       -c:a aac -b:a 160k -ac 2 \
       -metadata "title=$title" -movflags +faststart "$tmp" \
     && [[ -s "$tmp" ]]; then
    mv -f "$tmp" "$dest"; ok=$((ok+1)); echo "OK      $title  $(du -h "$dest" | cut -f1)"
  else
    rm -f "$tmp"; failed=$((failed+1)); echo "FAILED  $title"
  fi
  done_n=$((done_n+1))
done
emit "complete"
echo "SUMMARY ok=$ok skipped=$skipped failed=$failed total=$total elapsed=$(( $(date +%s)-start ))s"
