#!/usr/bin/env bash
# @pocTriage Render the spoken search prompt with Apple's Siri natural-premium voices via siri-tts-cli
# (https://github.com/maximilianromer/siri-tts-cli, MIT, v2.0.0, commit 6e818c5, built locally, ad-hoc signed;
# it calls Apple's private SiriTTSService framework, which `say` and AVSpeechSynthesizer cannot reach).
# Research and evidence: claudedocs/research/2026-12-08-siri-voice-capture/report.md.
# AUTHORED CAPTURE: the clips are rendered once, committed, hash-pinned in web/audio/MANIFEST-siri.json, and only
# replaced by a new run (a new voice or wording is a new hash).
# Usage: tools/make-prompt-audio-siri.sh <path to the siri-tts binary>
# One-off render (no manifest): PROMPT_TEXT="..." ONLY=siri-nora OUT=/some/dir tools/make-prompt-audio-siri.sh <binary>
set -euo pipefail
cd "$(dirname "$0")/.."
BIN="${1:?usage: make-prompt-audio-siri.sh <siri-tts binary>}"
TEXT="${PROMPT_TEXT:-What do you want to watch? Type or tap microphone.}"
OUT="${OUT:-web/audio/voices}"
ONLY="${ONLY:-}"
PROG=reports/.progress/siri-prompt.json
mkdir -p "$OUT" reports/.progress
tmp="$(mktemp -d)"; trap 'command rm -rf "$tmp"' EXIT

# slug | voice name | generation
VOICES=(
  "siri-nora|Nora|legacy" "siri-simone|Simone|legacy" "siri-aaron|Aaron|legacy" "siri-damon|Damon|legacy" "siri-quinn|Quinn|legacy"
  "siri-nora-expressive|nora|expressive" "siri-simone-expressive|simone|expressive" "siri-aaron-expressive|aaron|expressive"
  "siri-damon-expressive|damon|expressive" "siri-quinn-expressive|quinn|expressive" "siri-f-expressive|en-US-F|expressive" "siri-g-expressive|en-US-G|expressive"
)
total=${#VOICES[@]}; n=0
for row in "${VOICES[@]}"; do
  IFS='|' read -r slug voice gen <<<"$row"
  [ -z "$ONLY" ] || [ "$ONLY" = "$slug" ] || continue
  "$BIN" synthesize --engine siri --voice "$voice" --language en-US --generation "$gen" --strict-voice \
    -o "$tmp/$slug.wav" "$TEXT" >/dev/null
  # 80 ms lead and 250 ms tail of silence, then measured gain toward -16 LUFS with a limiter at -2.5 dBFS (headroom for
  # the AAC encoder's inter-sample overshoot), mono 48 kHz AAC 96 kbit/s for iOS Safari
  # (64 kbit/s made the encoder overshoot to +0.9 dBFS on Quinn, measured 2026-12-08; the encoded file's peak is re-checked below)
  ffmpeg -hide_banner -loglevel error -nostdin -y -i "$tmp/$slug.wav" -af \
    "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.25,areverse" \
    -ac 1 -ar 48000 "$tmp/$slug.trim.wav"
  python3 -I - "$tmp/$slug.trim.wav" "$OUT/$slug.m4a" "$tmp/probe.wav" <<'PY'
import re, subprocess, sys
src, dst, probe = sys.argv[1], sys.argv[2], sys.argv[3]
def ff(*a): return subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", *a], capture_output=True, text=True).stderr
def lufs(path):
    t = ff("-i", path, "-af", "ebur128=peak=true", "-f", "null", "-")
    return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", t)[-1])
gain = 0.0
for _ in range(4):  # the limiter eats loudness on peaky clips, so iterate the measured gain (at most 4 times)
    g = f"volume={gain:.2f}dB,alimiter=limit=0.75:attack=3:release=50:level=0"
    ff("-y", "-i", src, "-af", g, "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", probe)
    I = lufs(probe)
    if abs(I + 16.0) <= 0.6: break
    gain += (-16.0 - I) * 0.9
def peak(path):
    t = ff("-i", path, "-af", "ebur128=peak=true", "-f", "null", "-")
    return float(re.findall(r"Peak:\s+(-?[\d.]+) dBFS", t)[-1])
for _ in range(4):  # encode, then verify the ENCODED file's true peak stays under -1.0 dBFS; back the gain off if not
    g = f"volume={gain:.2f}dB,alimiter=limit=0.75:attack=3:release=50:level=0"
    ff("-y", "-i", src, "-af", g, "-ac", "1", "-ar", "48000", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", dst)
    p = peak(dst)
    if p <= -1.0: break
    gain -= (p + 1.5)
PY
  n=$((n+1)); printf '{"job":"siri-prompt","done":%d,"total":%d,"last":"%s"}\n' "$n" "$total" "$slug" > "$PROG"
done

[ -z "$ONLY" ] || { echo "{\"one_off\":\"$ONLY\"}"; exit 0; }
python3 -I - "$TEXT" <<'PY'
import hashlib, json, pathlib, sys
root = pathlib.Path("web/audio/voices")
clips = {p.stem: {"sha256": hashlib.sha256(p.read_bytes()).hexdigest(), "bytes": p.stat().st_size} for p in sorted(root.glob("siri-*.m4a"))}
m = {"author": "siri-tts-cli 2.0.0 (6e818c5) via Apple SiriTTSService", "text": sys.argv[1], "engine": "siri", "clips": clips}
pathlib.Path("web/audio/MANIFEST-siri.json").write_text(json.dumps(m, indent=1, sort_keys=True) + "\n")
print(json.dumps({"clips": len(clips)}))
PY
