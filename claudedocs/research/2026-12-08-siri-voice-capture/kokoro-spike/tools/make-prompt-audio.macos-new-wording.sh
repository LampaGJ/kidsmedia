#!/usr/bin/env bash
# @pocTriage Render the spoken search prompt with macOS `say` + `afconvert` (same recipe as
# ~/Projects/homebridge/mcp-atv/src/mcp_atv/tts.py: say -> afconvert), as AAC .m4a for iOS Safari.
# The clip is an AUTHORED CAPTURE: written here once, committed, hash recorded in web/audio/MANIFEST.json,
# never edited by hand; a change of voice or wording is a new run and a new hash.
# Usage: tools/make-prompt-audio.sh [slug]   (candidates: samantha junior)
#   With a slug: that candidate is also copied to web/audio/search-prompt.m4a (the file the app plays) and becomes the default.
#   Without a slug: only the candidates are rendered; search-prompt.m4a is left alone, because tools/make-prompt-audio-kokoro.py
#   owns the default (af_heart, issue #16). Both generators write the one web/audio/MANIFEST.json (tools/prompt_manifest.py).
# Voices are pinned by FULL name (a bare "Flo" or "Sandy" can resolve to a German voice). Flo and Shelley are listed by
# `say -v ?` but not downloaded on this Mac: they silently fall back to Samantha and Sandy, so they are not candidates.
# Sandy (English (US)) is listed too but also not downloaded: it renders byte-identical to Samantha, so it was dropped (issue #16).
# Every clip goes through the shared post step (trim, -16 LUFS, 80 ms lead, 250 ms tail, AAC mono 24 kHz) so candidates compare at equal loudness.
# To add a better voice: System Settings > Accessibility > Spoken Content > System Voice > Manage Voices, then add it to FULL.
set -euo pipefail
cd "$(dirname "$0")/.."
TEXT="What do you want to watch? Type or tap microphone."
RATE=160
SLUG="${1:-}"
declare -A FULL=([samantha]="Samantha" [junior]="Junior")
OUT=web/audio
mkdir -p "$OUT/voices"
tmp="$(mktemp -d)"; trap 'command rm -rf "$tmp"' EXIT

render() {  # render <voice> <dest.m4a>
  say -v "$1" -r "$RATE" -o "$tmp/c.aiff" "$TEXT"
  python3 -I tools/prompt_audio_post.py "$tmp/c.aiff" "$2"
}

for k in "${!FULL[@]}"; do render "${FULL[$k]}" "$OUT/voices/$k.m4a"; done
if [ -n "$SLUG" ]; then command cp "$OUT/voices/$SLUG.m4a" "$OUT/search-prompt.m4a"; fi

pairs=(); for k in "${!FULL[@]}"; do pairs+=("$k=${FULL[$k]}"); done
python3 -I tools/prompt_manifest.py macos "${SLUG:--}" "$TEXT" "$RATE" "${pairs[@]}"
