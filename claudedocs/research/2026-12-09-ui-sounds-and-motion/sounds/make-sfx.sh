#!/bin/bash
# Regenerates web/audio/sfx/** and measurements.json from events.json. Run: bash make-sfx.sh
# Needs ffmpeg with the native aac encoder and the sound library mounted at /Volumes/Process/Sound Effects.
set -euo pipefail
exec python3 -I "$(dirname "${BASH_SOURCE[0]}")/make_sfx.py"
