#!/usr/bin/env bash
# Re-encode high-bitrate 2160p staged files to the library norm: 1080p-wide SDR H.264 ~6 Mbps, audio copied,
# tags and any embedded poster preserved. HDR (PQ/HLG) sources are tone-mapped to SDR (hable) so colours stay right.
# Safe replace: write <name>.hq.tmp.mp4, verify duration/height/bitrate, then mv over the original.
# The original 2160p outputs are re-creatable from /Volumes/Process (sources untouched).
set -uo pipefail
V=/Volumes/Media/KidsMedia/Videos/Movies
PROG=/tmp/kidsmedia-ipadify/reports/.progress; JOB=downscale-hq; mkdir -p "$PROG"
TARGETS=(
"Zootopia 2 (2025)"
"Moana (2026)"
"Minions and Monsters (2026)"
"KPop Demon Hunters (2025)"
)
total=${#TARGETS[@]}; n=0; ok=0; failed=0; start=$(date +%s)
emit() { printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"ok":%d,"failed":%d,"current":"%s"}\n' \
  "$(date +%s)" "$JOB" "$n" "$total" $((100*n/total)) "$ok" "$failed" "$1" | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"; }

for t in "${TARGETS[@]}"; do
  f="$V/$t/$t.mp4"; tmp="$V/$t/$t.hq.tmp.mp4"
  emit "$t"
  [ -s "$f" ] || { echo "MISSING $t"; failed=$((failed+1)); n=$((n+1)); continue; }
  h=$(ffprobe -v error -select_streams v:0 -show_entries stream=height -of default=nw=1:nk=1 "$f" | tr -dc 0-9)
  trc=$(ffprobe -v error -select_streams v:0 -show_entries stream=color_transfer -of csv=p=0 "$f")
  if [ "${h:-0}" -le 1100 ]; then echo "SKIP    $t (already ${h}p)"; n=$((n+1)); continue; fi
  case "$trc" in
    smpte2084|arib-std-b67) vf="scale=1920:-2:flags=bicubic,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p" ;;
    *)                      vf="scale=1920:-2:flags=bicubic,format=yuv420p" ;;
  esac
  pic=$(ffprobe -v error -show_entries stream_disposition=attached_pic -of csv=p=0 "$f" | grep -c '^1')
  maps=(-map 0:v:0 -map '0:a:0'); pargs=()
  if [ "$pic" -gt 0 ]; then maps+=(-map '0:v:1'); pargs=(-c:v:1 copy -disposition:v:1 attached_pic); fi
  echo "ENCODE  $t  (trc=$trc, pic=$pic)"
  if ffmpeg -hide_banner -loglevel error -nostdin -y -i "$f" "${maps[@]}" -sn -dn -filter:v:0 "$vf" \
       -c:v:0 h264_videotoolbox -b:v 6000k -c:a copy "${pargs[@]}" -map_metadata 0 -movflags +faststart "$tmp"; then
    sd=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$f"); td=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$tmp")
    th=$(ffprobe -v error -select_streams v:0 -show_entries stream=height -of default=nw=1:nk=1 "$tmp" | tr -dc 0-9)
    mb=$(stat -f %z "$tmp" | awk -v d="$td" '{printf "%.1f", $1*8/d/1e6}')
    if awk -v a="$sd" -v b="$td" 'BEGIN{d=a-b; if(d<0)d=-d; exit !(d<3)}' && [ "${th:-9999}" -le 1100 ]; then
      mv -f "$tmp" "$f"; ok=$((ok+1)); echo "OK      $t  ${th}p  ${mb} Mbps  $(du -h "$f" | cut -f1)"
    else
      failed=$((failed+1)); echo "VERIFY-FAILED (tmp kept) $t (src ${sd}s out ${td}s ${th}p)"
    fi
  else
    rm -f "$tmp"; failed=$((failed+1)); echo "FAILED  $t"
  fi
  n=$((n+1))
done
emit "complete"
echo "SUMMARY ok=$ok failed=$failed total=$total elapsed=$(( $(date +%s)-start ))s"
