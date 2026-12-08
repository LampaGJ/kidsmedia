# Spoken search prompt

Opening the search bar plays one short clip, `web/audio/search-prompt.m4a`: Siri voice **Nora** (natural generation) saying
"What do you want to watch?". The Pi only serves the finished file; nothing is synthesized at runtime. The app plays the fixed
name `audio/search-prompt.m4a` (the Pi sends `Cache-Control: no-cache` for audio, so a new clip reaches devices on their next tap).

The clip is an authored capture: rendered once, committed, and pinned by hash in `web/audio/MANIFEST.json`
(`search_prompt.sha256`). Change it by re-rendering, which produces a new hash, never by editing the file.

## Why a third-party tool renders it

`say`, `NSSpeechSynthesizer` and `AVSpeechSynthesizer` cannot use the Siri natural-premium voices. Measured on macOS 27.0.1:
`say -v <Siri voice>` silently falls back to Samantha, AVSpeech lists 180 public voices and no Siri one, and loading Apple's
private SiriTTS framework from an ordinary binary traps. Apple says the same for AVSpeechSynthesizer (WWDC20 session 10022).
The research and sources are in `claudedocs/research/2026-12-08-siri-voice-capture/report.md`.

[`siri-tts-cli`](https://github.com/maximilianromer/siri-tts-cli) (MIT) reaches the voices through a helper that owns the private
framework. Its author reports macOS 27.0.1 as verified. We read its source (no outside network hosts; it starts only
`/usr/bin/open` and `sw_vers`) and pinned **v2.0.0, commit `6e818c5`**.

## Re-rendering

Needs Apple silicon, Xcode 26 or newer, `ffmpeg`, and the Siri voices downloaded in System Settings, Accessibility, Spoken Content,
System Voice, Manage Voices.

```
git clone https://github.com/maximilianromer/siri-tts-cli.git /tmp/siri-tts-src
git -C /tmp/siri-tts-src checkout 6e818c5
(cd /tmp/siri-tts-src && swift build -c release --disable-sandbox && codesign --force --sign - .build/release/siri-tts)
/tmp/siri-tts-src/.build/release/siri-tts doctor                  # must end "verified-by-live-probe"

# the shipped clip (text and voice as committed):
PROMPT_TEXT="What do you want to watch?" ONLY=siri-nora OUT=/tmp/nora \
  tools/make-prompt-audio-siri.sh /tmp/siri-tts-src/.build/release/siri-tts
```

`tools/make-prompt-audio-siri.sh` trims silence (80 ms lead, 250 ms tail), applies a measured gain toward -16 LUFS with a limiter,
encodes mono 48 kHz AAC at 96 kbit/s (64 kbit/s overshot to +0.9 dBFS on one voice), and re-checks the encoded file's peak
(at most -1 dBFS). With no `ONLY`, it renders all 12 en-US variants into `web/audio/voices/` and writes `MANIFEST-siri.json`.

Copy the result to `web/audio/search-prompt.m4a`, update `search_prompt` in `web/audio/MANIFEST.json`, commit, and push the single
file to `/opt/kidsmedia/web/audio/` (a data push; no reprovision).

## Limits

- The renderer depends on Apple's private framework. A macOS update can break it; the shipped clip keeps working because it is
  just a file. If it breaks, the archived local neural alternative is
  `claudedocs/research/2026-12-08-siri-voice-capture/kokoro-spike/` (Kokoro-82M; nobody has listened to those clips).
- The first render after the Siri daemon starts cold once differed by a few bytes from three later identical renders; trust a
  repeat run, not the first file.
- Not tested: autoplay and the silent switch on a real iPad. iOS plays the clip only inside the search tap.
