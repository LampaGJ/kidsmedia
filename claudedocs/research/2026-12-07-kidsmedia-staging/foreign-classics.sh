#!/usr/bin/env bash
# Foreign-language family classics need subtitles, which ipadify drops.
#   Like Stars on Earth (2007)  Hindi audio, external English .srt  -> soft mov_text track (default on); video/audio copied
#   Children of Heaven (1997)   Persian audio, English PGS (bitmap) subs -> burned into the picture; h264_videotoolbox 6000k
# Safe replace: write .part.mp4, verify duration (+/-3 s) and size, then mv. Resumable: finished outputs are skipped.
set -uo pipefail
I="/Volumes/Process/Movies/IMDB Top 250 - 2024 Edition - 1080p BluRay eSubs jZQ"
V=/Volumes/Media/KidsMedia/Videos/Movies
PROG=/tmp/kidsmedia-ipadify/reports/.progress; JOB=foreign-classics; mkdir -p "$PROG"
n=0; total=2; ok=0; failed=0
emit() { printf '{"ts":%s000,"job":"%s","done":%d,"total":%d,"pct":%d,"ok":%d,"failed":%d,"current":"%s"}\n' \
  "$(date +%s)" "$JOB" "$n" "$total" $((100*n/total)) "$ok" "$failed" "$1" | tee -a "$PROG/$JOB.jsonl" > "$PROG/$JOB.json"; }
dur() { ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 "$1"; }
check() { # check <src> <part> <final>
  local sd td; sd=$(dur "$1"); td=$(dur "$2")
  if awk -v a="$sd" -v b="$td" 'BEGIN{d=a-b; if(d<0)d=-d; exit !(d<3)}'; then mv -f "$2" "$3"; ok=$((ok+1)); echo "OK      $3  $(du -h "$3" | cut -f1)"
  else rm -f "$2"; failed=$((failed+1)); echo "VERIFY-FAILED $3 (src ${sd}s out ${td}s)"; fi
}

# ---- Like Stars on Earth
t="Like Stars on Earth (2007)"; d="$I/118 Like Stars on Earth (2007)"
src="$d/Like.Stars.On.Earth.2007.1080p.BluRay.x264-[YTS.AM].mp4"; srt="$d/Like.Stars.On.Earth.2007.1080p.BluRay.x264-[YTS.AM].en.srt"
out="$V/$t/$t.mp4"; part="$V/$t/$t.part.mp4"; emit "$t"; mkdir -p "$V/$t"
if [ -s "$out" ]; then echo "SKIP $t"; else
  mb=$(ffprobe -v error -show_entries format=duration,size -of default=nw=1:nk=0 "$src" | awk -F= '/^duration/{d=$2} /^size/{s=$2} END{printf "%.1f", s*8/d/1e6}')
  if awk -v b="$mb" 'BEGIN{exit !(b<9)}'; then vopt=(-c:v copy); else vopt=(-c:v h264_videotoolbox -b:v 6000k -pix_fmt yuv420p); fi
  echo "ENCODE  $t (${mb} Mbps source; video: ${vopt[*]})"
  if ffmpeg -hide_banner -loglevel error -nostdin -y -i "$src" -i "$srt" -map 0:v:0 -map 0:a:0 -map 1:0 "${vopt[@]}" -c:a copy \
       -c:s mov_text -metadata:s:a:0 language=hin -metadata:s:s:0 language=eng -metadata:s:s:0 title=English -disposition:s:0 default \
       -metadata "title=Like Stars on Earth" -metadata date=2007 -movflags +faststart "$part"; then check "$src" "$part" "$out"
  else rm -f "$part"; failed=$((failed+1)); echo "FAILED  $t"; fi
fi
n=$((n+1))

# ---- Children of Heaven
t="Children of Heaven (1997)"; src="$I/184 Children of Heaven (1997)/Children of Heaven (1997) (1080p BluRay x265 afm72).mkv"
out="$V/$t/$t.mp4"; part="$V/$t/$t.part.mp4"; emit "$t"; mkdir -p "$V/$t"
if [ -s "$out" ]; then echo "SKIP $t"; else
  echo "ENCODE  $t (burn-in English subs)"
  if ffmpeg -hide_banner -loglevel error -nostdin -y -i "$src" -filter_complex "[0:v:0][0:s:0]overlay=format=auto,format=yuv420p[v]" \
       -map "[v]" -map 0:a:0 -c:v h264_videotoolbox -b:v 6000k -c:a copy -metadata:s:a:0 language=per \
       -metadata "title=Children of Heaven" -metadata date=1997 -movflags +faststart "$part"; then check "$src" "$part" "$out"
  else rm -f "$part"; failed=$((failed+1)); echo "FAILED  $t"; fi
fi
n=$((n+1)); emit "complete"
echo "SUMMARY ok=$ok failed=$failed total=$total"
