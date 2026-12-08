#!/usr/bin/env bash
# print: <status>\t<path>   status = DRM (drms/drmi tag), FREE, or ERR. Read-only.
f="$1"
t=$(ffprobe -v error -show_entries stream=codec_tag_string -of csv=p=0 "$f" 2>/dev/null | tr '\n' ' ')
if [[ -z "$t" ]]; then printf 'ERR\t%s\n' "$f"
elif [[ "$t" == *drm* ]]; then printf 'DRM\t%s\n' "$f"
else printf 'FREE\t%s\n' "$f"; fi
