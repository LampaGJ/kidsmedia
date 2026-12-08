#!/usr/bin/env bash
# Capture step: FULL-episode whisper-turbo transcripts for every episode-length rip file (17.5-27 min).
# One input per mlx_whisper call. Resumable (skips non-empty). Temp wav deleted per file by explicit path.
# Progress: progress/tt-transcribe-full.json
set -uo pipefail
SRC="/Volumes/Media/Rips/Teen Titans"
HERE="$(cd "$(dirname "$0")" && pwd)"
PROG="$HERE/progress"; JOB=tt-transcribe-full
mkdir -p "$HERE/audio" "$HERE/transcripts-full" "$PROG"
mapfile -t FILES < <(find "$SRC" -name '*.mkv' ! -name '._*' | sort)
LIST=()
for f in "${FILES[@]}"; do
  d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f" | cut -d. -f1)
  [[ "${d:-0}" -ge 1050 && "${d:-0}" -le 1620 ]] && LIST+=("$f")
done
total=${#LIST[@]}; n=0; start=$(date +%s)
for f in "${LIST[@]}"; do
  n=$((n+1))
  disc=$(basename "$(dirname "$f")" | sed 's/.*Season //'); base=$(basename "$f" .mkv); id="d${disc}_${base}"
  if [[ ! -s "$HERE/transcripts-full/$id.txt" ]]; then
    ffmpeg -v error -nostdin -y -i "$f" -map 0:a:0 -ac 1 -ar 16000 "$HERE/audio/$id.wav" \
      && ~/.local/bin/mlx_whisper "$HERE/audio/$id.wav" --model mlx-community/whisper-turbo --language en \
           --condition-on-previous-text False --output-dir "$HERE/transcripts-full" --output-format txt --verbose False >/dev/null 2>&1
    command rm -f "$HERE/audio/$id.wav"
  fi
  printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"current":"%s","elapsed":%d}\n' "$(date +%s)" "$JOB" "$n" "$total" $((100*n/total)) "$id" $(( $(date +%s)-start )) \
    | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"
done
echo "complete $(ls "$HERE/transcripts-full"/*.txt | wc -l)/$total in $(( $(date +%s)-start ))s"
