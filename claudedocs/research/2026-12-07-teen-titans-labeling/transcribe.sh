#!/usr/bin/env bash
# Capture step (model output is captured, never inside the matching transform):
# first 6 min of audio of every rip file -> whisper-turbo text. Resumable (skips existing .txt).
set -uo pipefail
SRC="/Volumes/Media/Rips/Teen Titans"
HERE="$(cd "$(dirname "$0")" && pwd)"
PROG="$HERE/progress"; JOB=tt-transcribe
mkdir -p "$HERE/audio" "$HERE/transcripts" "$PROG"
mapfile -t FILES < <(find "$SRC" -name '*.mkv' | sort)
total=${#FILES[@]}; n=0; start=$(date +%s)
for f in "${FILES[@]}"; do
  n=$((n+1))
  disc=$(basename "$(dirname "$f")" | sed 's/.*Season //'); base=$(basename "$f" .mkv)
  id="d${disc}_${base}"
  if [[ ! -s "$HERE/transcripts/$id.txt" ]]; then
    ffmpeg -v error -nostdin -y -t 360 -i "$f" -map 0:a:0 -ac 1 -ar 16000 "$HERE/audio/$id.wav" \
      && ~/.local/bin/mlx_whisper "$HERE/audio/$id.wav" --model mlx-community/whisper-turbo --language en \
           --output-dir "$HERE/transcripts" --output-format txt --verbose False >/dev/null 2>&1
    rm -f "$HERE/audio/$id.wav"
  fi
  printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"current":"%s"}\n' "$(date +%s)" "$JOB" "$n" "$total" $((100*n/total)) "$id" \
    | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"
done
echo "complete $(ls "$HERE/transcripts"/*.txt | wc -l)/$total in $(( $(date +%s)-start ))s"
