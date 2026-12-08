# Kokoro-82M spike (issue #16), superseded by the Siri Nora voice

Status: archived. The owner chose Nora (rendered with siri-tts-cli, commit e513d1d) and the phrase "What do you want to watch?" on 2026-12-08, so none of this is wired into `web/`. The clips here use the earlier phrase "What do you want to watch? Type or tap microphone."

## What ran

- Model: `prince-canuma/Kokoro-82M` (MLX copy of hexgrad/Kokoro-82M, Apache-2.0), revision `e02c9eada7ce7416798af36b190a8a2dd2ecd566`, in the HF cache `/Volumes/Models/huggingface`. No existing TTS model was reused (none was present).
- Venv `/Volumes/Models/venvs/kokoro-tts` (Python 3.12.13), pins in `tools/kokoro-requirements.txt` (mlx-audio 0.6.10, mlx 0.32.5, misaki 0.9.4, spaCy model en_core_web_sm 3.8.0). No brew package was installed (espeakng-loader ships espeak).
- Voices rendered at speed 0.95, MLX seed 0: af_heart, af_bella, af_nicole, af_sarah, af_sky, bf_emma, am_michael (all seven exist in the model; none skipped).
- Post step (`tools/prompt_audio_post.py`, ffmpeg): trim silence, gain to -16 LUFS with a peak limiter, 80 ms lead, 250 ms tail, AAC 64 kbit/s mono 24 kHz in .m4a.
- A full render of seven voices takes about 4.7 s on the Metal GPU (model load 0.2 s once cached; first voice about 2 s, the others 0.2 to 0.8 s each).
- `MANIFEST.kokoro-run.json` holds the model file sha256 values and each clip's sha256. `macos-new-wording/` holds Samantha and Junior rendered with the longer phrase (Sandy (English (US)) is not downloaded and renders byte-identical to Samantha, so it was dropped).

## Measured (tools/verify-prompt-audio.py)

| clip | duration s | LUFS | peak dBFS |
|---|---|---|---|
| af_heart | 2.95 | -16.1 | -2.40 |
| af_bella | 3.07 | -16.0 | -2.52 |
| af_nicole | 4.47 | -15.6 | -2.23 |
| af_sarah | 3.00 | -16.2 | -2.21 |
| af_sky | 2.92 | -16.4 | -2.45 |
| bf_emma | 2.86 | -16.1 | -2.44 |
| am_michael | 3.21 | -16.3 | -2.26 |

All files: codec aac, container mov,mp4,m4a, mono, 24 kHz, lead about 85 ms, tail 250 ms.

## Not verified

- Audible quality: nobody listened (no ASR check was run either).
- Byte-identical re-render: on the GPU the raw audio differs between runs by about 1e-7 (float reduction order), and 4 of 7 AAC files differed in bytes between two runs. On the CPU (`mx.set_default_device(mx.cpu)`) two renders in one process were identical (max difference 0.0); the cross-process CPU comparison did not finish. The committed clip hash would be the pin.
- The scripts were archived out of `tools/`: `make-prompt-audio-kokoro.py` loads its siblings from its own folder but computes `REPO_ROOT` as the parent of that folder, so run them from a copy in `tools/`.
