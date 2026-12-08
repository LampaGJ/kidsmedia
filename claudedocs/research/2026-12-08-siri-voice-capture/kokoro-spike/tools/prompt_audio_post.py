#!/usr/bin/env python3
# @pocTriage: shared ffmpeg post-process for every spoken-prompt candidate (issue #16), so all voices are compared at equal loudness.
# trim silence at both ends (-45 dBFS), gain to -16 LUFS integrated with a peak limiter (sample peak stays under about -2.5 dBFS),
# 80 ms lead + 250 ms tail, AAC 64 kbit/s mono 24 kHz in .m4a (ipod muxer, bitexact, no metadata).
# Deterministic: ffmpeg only, no randomness. Usage: python3 -I tools/prompt_audio_post.py <in.wav|aiff> <out.m4a>
# Imported by tools/make-prompt-audio-kokoro.py; called by tools/make-prompt-audio.sh. Stdlib only.
import json, pathlib, subprocess, sys

LEAD_MS, TAIL_MS = 80, 250
TARGET_LUFS = -16.0
LIMIT = 0.75  # linear, about -2.5 dBFS; AAC encoding can overshoot a little
TRIM = "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse"
DESCRIPTION = (f"ffmpeg silenceremove -45 dB both ends, gain to {TARGET_LUFS} LUFS (two measure passes) + alimiter {LIMIT}, "
               f"{LEAD_MS} ms lead + {TAIL_MS} ms tail, AAC 64 kbit/s mono 24 kHz in .m4a (ipod muxer, bitexact)")


def ff(*args):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostdin", "-y", *args], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"ffmpeg failed: {r.stderr[-800:]}")
    return r.stderr


def loudness(src, af):
    err = ff("-i", str(src), "-af", f"{af},loudnorm=I={TARGET_LUFS}:print_format=json", "-f", "null", "-")
    return float(json.JSONDecoder().raw_decode(err[err.rindex("{"):])[0]["input_i"])


def heartbeat(stage, dest):  # pollable status, reports/.progress/prompt_audio_post.json (the lead's progress contract, 3 s job)
    d = pathlib.Path(__file__).resolve().parent.parent / "reports" / ".progress"
    d.mkdir(parents=True, exist_ok=True)
    (d / "prompt_audio_post.json").write_text(json.dumps({"job": "prompt_audio_post", "stage": stage, "dest": str(dest)}) + "\n")


def post_process(src, dest):
    heartbeat("measure", dest)
    gain = TARGET_LUFS - loudness(src, TRIM)
    for _ in range(2):  # the limiter lowers the loudness a little, so correct the gain twice from the limited result
        gain += TARGET_LUFS - loudness(src, f"{TRIM},volume={gain:.3f}dB,alimiter=limit={LIMIT}:level=disabled")
    chain = f"{TRIM},volume={gain:.3f}dB,alimiter=limit={LIMIT}:level=disabled,aresample=24000,adelay={LEAD_MS},apad=pad_dur={TAIL_MS / 1000}"
    heartbeat("encode", dest)
    ff("-i", str(src), "-af", chain, "-ac", "1", "-ar", "24000", "-c:a", "aac", "-b:a", "64k",
       "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", "-f", "ipod", str(dest))


if __name__ == "__main__":
    post_process(sys.argv[1], sys.argv[2])
