#!/usr/bin/env bash
# Re-encode the high-bitrate 1080p H.264 Shrek films to the library norm (~6 Mbps), audio copied, tags and
# embedded poster preserved. Waits for the staging->T7 sync (build-site.log gets 'build_exit=') so no file is
# swapped under rsync. Safe replace: write .hq.tmp.mp4, verify duration/height/bitrate, then mv over the original.
# Films under MIN_MBPS are skipped. Sources for the film files live on /Volumes/Media/Movies (untouched).
set -uo pipefail
V=/Volumes/Media/KidsMedia/Videos/Movies
PROG=/tmp/kidsmedia-ipadify/reports/.progress; JOB=rebitrate-shrek; mkdir -p "$PROG"
MIN_MBPS=7.5
TARGETS=("Shrek" "Shrek 2" "Shrek the Third" "Shrek Forever After")
total=${#TARGETS[@]}; n=0; ok=0; failed=0; skipped=0; start=$(date +%s)
emit() { printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"ok":%d,"skipped":%d,"failed":%d,"current":"%s"}\n' \
  "$(date +%s)" "$JOB" "$n" "$total" $((100*n/total)) "$ok" "$skipped" "$failed" "$1" | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"; }
mbps() { ffprobe -v error -show_entries format=duration,size -of default=nw=1:nk=0 "$1" | awk -F= '/^duration/{d=$2} /^size/{s=$2} END{printf "%.1f", s*8/d/1e6}'; }
vh() { ffprobe -v error -select_streams v:0 -show_entries stream=height -of default=nw=1:nk=1 "$1" | tr -dc 0-9; }

emit "waiting-for-sync"
while ! grep -q '^build_exit=' /tmp/kidsmedia-sync/build-site.log 2>/dev/null && [ $SECONDS -lt 7200 ]; do sleep 15; done

for t in "${TARGETS[@]}"; do
  emit "$t"
  f=$(ls "$V/$t/"*.mp4 2>/dev/null | grep -v '/\._' | grep -v '\.tmp\.mp4$' | head -1)
  [ -n "$f" ] && [ -s "$f" ] || { echo "MISSING $t"; failed=$((failed+1)); n=$((n+1)); continue; }
  tmp="${f%.mp4}.hq.tmp.mp4"; before=$(mbps "$f"); h=$(vh "$f")
  if awk -v b="$before" -v m="$MIN_MBPS" 'BEGIN{exit !(b<m)}'; then
    echo "SKIP    $t (${before} Mbps)"; skipped=$((skipped+1)); n=$((n+1)); continue
  fi
  pic=$(ffprobe -v error -show_entries stream_disposition=attached_pic -of csv=p=0 "$f" | grep -c '^1')
  maps=(-map 0:v:0 -map '0:a:0'); pargs=()
  if [ "$pic" -gt 0 ]; then maps+=(-map '0:v:1'); pargs=(-c:v:1 copy -disposition:v:1 attached_pic); fi
  echo "ENCODE  $t  (${before} Mbps, ${h}p, pic=$pic)"
  if ffmpeg -hide_banner -loglevel error -nostdin -y -i "$f" "${maps[@]}" -sn -dn -filter:v:0 "format=yuv420p" \
       -c:v:0 h264_videotoolbox -b:v 6000k -c:a copy "${pargs[@]}" -map_metadata 0 -movflags +faststart "$tmp"; then
    sd=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$f"); td=$(ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$tmp")
    th=$(vh "$tmp"); after=$(mbps "$tmp")
    if awk -v a="$sd" -v b="$td" 'BEGIN{d=a-b; if(d<0)d=-d; exit !(d<3)}' && [ "${th:-0}" = "$h" ] && awk -v x="$after" 'BEGIN{exit !(x<8)}'; then
      mv -f "$tmp" "$f"; ok=$((ok+1)); echo "OK      $t  ${h}p  ${before} -> ${after} Mbps  $(du -h "$f" | cut -f1)"
    else
      failed=$((failed+1)); echo "VERIFY-FAILED (tmp kept) $t (src ${sd}s out ${td}s ${th}p ${after} Mbps)"
    fi
  else
    rm -f "$tmp"; failed=$((failed+1)); echo "FAILED  $t"
  fi
  n=$((n+1))
done
emit "complete"
echo "SUMMARY ok=$ok skipped=$skipped failed=$failed total=$total elapsed=$(( $(date +%s)-start ))s"
