---
review_by: 2027-01-08
date: 2026-12-08
question: How can a script render a fixed phrase to an audio file with the Siri "natural premium" voices on macOS 27.0.1?
produced_by: agent-primary-source-researcher (no shell), saved here by the lead; every URL read 2026-12-08
---

# Siri natural-premium voice to an audio file on macOS 27.0.1

Phrase: "What do you want to watch? Type or tap microphone."

## TL;DR

- Public routes do not give an ordinary process the Siri voices. WWDC20 session 10022: Siri voices selectable in Spoken Content are not available through the AVSpeechSynthesizer API; a fallback voice with the same language code is used. Project READMEs say `say` silently falls back. The lead's measurements on this Mac match both (say falls back to Samantha; AVSpeech lists 180 voices, none Siri; dlopen of SiriTTS traps).
- Two third-party tool families do reach the Siri voices:
  - `siri-tts-cli` (maximilianromer): a helper process owns the private macOS framework. README: version 2 verified on macOS 27.0.1 (26A434), this Mac's version. 14 stars, 7 forks, MIT, needs macOS 15.6+, Apple silicon, Xcode 26+ to build.
  - `siri-say` (marcomontalbano) and `say-voice` (bevry-vibes): run AVSpeechSynthesizer inside Apple's own `swift` interpreter, because Siri voices are exposed only to Apple-signed processes. No source says it works on macOS 26 or 27.
- Shortcuts, TextEdit, Automator, osascript, VoiceOver and loopback capture are UNVERIFIED (no source fetched).

## Recommended first route

```
brew tap maximilianromer/siri-tts-cli https://github.com/maximilianromer/siri-tts-cli.git
brew install maximilianromer/siri-tts-cli/siri-tts-cli
siri-tts doctor
siri-tts voices
siri-tts voices --install quinn --wait     # only if quinn is not listed as installed
siri-tts synthesize --engine siri --voice quinn --language en-US -o /tmp/quinn.wav "What do you want to watch? Type or tap microphone."
echo "exit=$?"; afinfo /tmp/quinn.wav
```

Observable checks: `siri-tts doctor` runs a non-silent synthesis probe. `--engine siri` never falls back to the public engine, so exit 0 means the Siri engine rendered the file (exit 3, 4, 5 = no engine, voice not found, daemon unreachable). `afinfo` should show 48 kHz mono. Render twice and compare sha256 for determinism. Try lowercase (`aaron`, expressive, macOS 27) and capitalised (`Aaron`, legacy) per voice. README names only Aaron, aaron, Arthur; quinn, damon, nora, simone, en-US-F, en-US-G are unverified until `siri-tts voices` lists them.

Fallback: `siri-say --out /tmp/x.wav "<phrase>"`, or a Swift script run as `swift script.swift` (host process = Apple's interpreter): enumerate `AVSpeechSynthesisVoice.speechVoices()`, filter by name or identifier, `AVSpeechSynthesizer().write(utterance)` appending each `AVAudioPCMBuffer` to an `AVAudioFile`, keep the run loop alive until a zero-length buffer. This sketch is the researcher's own and untested.

## Findings (labels: PRIMARY-Apple, PRIMARY-code, README, ANECDOTE)

- PRIMARY-Apple, WWDC20 10022: Siri voices not available through AVSpeechSynthesizer; fallback voice used. https://developer.apple.com/videos/play/wwdc2020/10022/ (2020; the only Apple statement fetched)
- PRIMARY-Apple, AVSpeechSynthesisVoice JSON docs: no Siri mention in the fetch summary (absence in a summary, not proof). https://developer.apple.com/tutorials/data/documentation/avfaudio/avspeechsynthesisvoice.json
- PRIMARY-code, Chromium tts_mac.mm: Spoken Content selection read from NSUserDefaults suite `com.apple.Accessibility`, key `SpokenContentDefaultVoiceSelectionsByLanguage` (array; second element a dictionary with `voiceId`), resolved with `AVSpeechSynthesisVoice voiceWithIdentifier:`, fallback to deprecated `NSSpeechSynthesizer.defaultVoice`; no Siri-specific handling; key undocumented by Apple. https://chromium.googlesource.com/chromium/src.git/+/lkgr-android-internal/content/browser/speech/tts_mac.mm
- README, say-voice (1 star, RPL-1.5): `say` silently falls back; Siri voices exposed only to Apple-signed processes such as the Swift interpreter in Xcode CLT; renders to a temp CAF and plays with afplay; a compiled SwiftPM binary cannot see the voices; macOS 14+; does not save to a chosen file. https://github.com/bevry-vibes/say-voice
- README, siri-say (3 stars, MIT): AVSpeechSynthesizer directly; `--out` writes wav, m4a, aac, aiff, caf or stdout; Siri voices only for Apple-signed processes, signing does not work around it, the entitlement is Apple-private. https://github.com/marcomontalbano/siri-say
- README, siri-tts-cli (14 stars, MIT): CLI, local OpenAI-compatible HTTP server (`siri-tts serve`) and Swift SDK; `--engine siri|av|auto`; WAV default, CAF, raw PCM; version 2 adds expressive voices on macOS 27 with pace and expressivity 1-5; `--install` only requests a voice (use `--wait` or `--status`); verified only on macOS 27.0.1 (26A434). It does not name the private framework or say how its helper passes the signing restriction. https://raw.githubusercontent.com/maximilianromer/siri-tts-cli/main/README.md and https://github.com/maximilianromer/siri-tts-cli
- ANECDOTE, Apple Developer Forums 2026: on macOS 26.1 and 26.4 system features ignore a selected Siri voice and use Samantha; Apple staff replies procedural. https://developer.apple.com/forums/thread/818500
- ANECDOTE, Apple Developer Forums 2021: a downloaded Siri voice absent from `speechVoices()`, no answer. https://developer.apple.com/forums/thread/676726

## Unverified

Shortcuts "Speak Text" offering Siri voices and any file-writing action; TextEdit "Add to Music as Spoken Track"; osascript say-saving-to; Automator Text to Audio File; Speak selection; VoiceOver; afspeak; loopback or ScreenCaptureKit capture; writing the `com.apple.Accessibility` key from a script (location sourced, effect not); `AVSpeechSynthesisProviderAudioUnit` route; whether a binary with `disable-library-validation` can load SiriTTS.framework and what the dlopen trap means.

## Gaps

Forum threads 682438 and 804648 returned HTTP 429; the HTML Apple doc page returned a title only; no last-commit dates for the three GitHub projects; unfetched leads: LukeChannings/macos-speech-server (snippet claims Siri voices via /usr/bin/say, which conflicts with the lead's measurement), geragarazagh/tts, DeMoZ/Chang issue on Siri Voice 1, sunnychapple/waypoint PR 114; no Apple release-note statement for macOS 14 to 27; no source on whether the swift-interpreter route still works on macOS 27.

## Confidence

Medium. Three independent READMEs and one 2020 Apple statement agree that Siri voices reach only Apple-signed hosts or a private-framework helper, matching the lead's four measurements. The macOS 27.0.1 claim for siri-tts-cli is the author's and was not independently tested.

## Sources read (all 2026-12-08)

developer.apple.com forums 676726, 818500; WWDC20 10022; AVSpeechSynthesisVoice JSON; github.com/bevry-vibes/say-voice; github.com/maximilianromer/siri-tts-cli (and raw README); github.com/marcomontalbano/siri-say; chromium tts_mac.mm. Searches: AVSpeechSynthesisVoice Siri voices third-party; macOS Tahoe say Siri natural premium; Shortcuts Speak Text Siri voices; github Siri voices macOS say OR AVSpeechSynthesizer OR TTSSpeechSynthesizer OR SiriTTS; Shortcuts shortcuts run save spoken audio; Spoken Content defaults write.
