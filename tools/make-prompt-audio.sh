#!/usr/bin/env bash
# @pocTriage Render the spoken search prompt with macOS `say` + `afconvert` (same recipe as
# ~/Projects/homebridge/mcp-atv/src/mcp_atv/tts.py: say -> afconvert), as AAC .m4a for iOS Safari.
# The clip is an AUTHORED CAPTURE: written here once, committed, hash recorded in web/audio/MANIFEST.json,
# never edited by hand; a change of voice or wording is a new run and a new hash.
# Usage: tools/make-prompt-audio.sh [slug]   (default: samantha; candidates: samantha sandy junior)
# Voices are pinned by FULL name (a bare "Flo" or "Sandy" can resolve to a German voice). Flo and Shelley are listed by
# `say -v ?` but not downloaded on this Mac: they silently fall back to Samantha and Sandy, so they are not candidates.
# To add a better voice: System Settings > Accessibility > Spoken Content > System Voice > Manage Voices, then add it to FULL.
set -euo pipefail
cd "$(dirname "$0")/.."
TEXT="Type letters, or tap microphone to ask"
RATE=160
SLUG="${1:-samantha}"
declare -A FULL=([samantha]="Samantha" [sandy]="Sandy (English (US))" [junior]="Junior")
OUT=web/audio
mkdir -p "$OUT/voices"
tmp="$(mktemp -d)"; trap 'command rm -rf "$tmp"' EXIT

render() {  # render <voice> <dest.m4a>
  say -v "$1" -r "$RATE" -o "$tmp/c.aiff" "$TEXT"
  afconvert -f m4af -d aac -b 64000 -s 3 "$tmp/c.aiff" "$2"
}

for k in "${!FULL[@]}"; do render "${FULL[$k]}" "$OUT/voices/$k.m4a"; done
command cp "$OUT/voices/$SLUG.m4a" "$OUT/search-prompt.m4a"

python3 -I - "${FULL[$SLUG]}" "$TEXT" "$RATE" <<'PY'
import hashlib, json, pathlib, sys
voice, text, rate = sys.argv[1], sys.argv[2], int(sys.argv[3])
root = pathlib.Path("web/audio")
h = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
m = {"author": "macOS say + afconvert", "text": text, "rate_wpm": rate, "default_voice": voice,
     "search_prompt": {"file": "search-prompt.m4a", "sha256": h(root / "search-prompt.m4a"), "bytes": (root / "search-prompt.m4a").stat().st_size},
     "candidates": {p.stem: {"sha256": h(p), "bytes": p.stat().st_size} for p in sorted((root / "voices").glob("*.m4a"))}}
(root / "MANIFEST.json").write_text(json.dumps(m, indent=1, sort_keys=True) + "\n")
print(json.dumps({k: m[k] for k in ("default_voice", "search_prompt")}))
PY
