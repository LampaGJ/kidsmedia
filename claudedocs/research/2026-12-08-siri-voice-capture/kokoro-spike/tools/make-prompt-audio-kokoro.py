#!/Volumes/Models/venvs/kokoro-tts/bin/python
# @pocTriage: becomes the committed, replayable capture step for the spoken search prompt (candidate voices, issue #16);
# once a voice is chosen, the app keeps only the committed .m4a and this script stays as its provenance.
# Render the prompt with Kokoro-82M (Apache-2.0, local neural TTS, mlx-audio on Apple Silicon),
# then tools/prompt_audio_post.py (ffmpeg: trim, -16 LUFS, AAC .m4a for iOS Safari).
# AUTHORED CAPTURE: fixed text, fixed voice ids, fixed speed, fixed MLX seed, pinned model revision; the clips are
# committed and their hashes recorded in web/audio/MANIFEST.json. A change of text, voice or model is a new run and a new hash.
# No model call happens at app run time: the app plays the committed files.
# Usage (foreground shell, reads /Volumes/Models):
#   /Volumes/Models/venvs/kokoro-tts/bin/python -I tools/make-prompt-audio-kokoro.py [--default af_heart] [--out DIR]
# Env: HF_HOME is forced to /Volumes/Models/huggingface. Setup (once): uv venv --python 3.12 /Volumes/Models/venvs/kokoro-tts;
#   uv pip install --python <venv>/bin/python mlx-audio "misaki[en]" soundfile   (pins: tools/kokoro-requirements.txt)
import argparse, hashlib, importlib.util, json, os, pathlib, subprocess, sys, tempfile, time

os.environ["HF_HOME"] = "/Volumes/Models/huggingface"
HERE = pathlib.Path(__file__).resolve().parent
REPO_ROOT = HERE.parent


def _load(name):  # python -I drops the script folder from sys.path, so load sibling tools by path
    spec = importlib.util.spec_from_file_location(name, HERE / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


pa = _load("prompt_audio_post")

TEXT = "What do you want to watch? Type or tap microphone."
VOICES = ["af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky", "bf_emma", "am_michael"]
SPEED = 0.95
SEED = 0
MODEL_ID = "prince-canuma/Kokoro-82M"  # MLX-ready copy of hexgrad/Kokoro-82M (Apache-2.0)
MODEL_REVISION = "e02c9eada7ce7416798af36b190a8a2dd2ecd566"
WHY_DEFAULT = ("af_heart is the warmest of the stock Kokoro voices and the most natural of the candidates, "
               "to be confirmed by listening on an iPad")


def progress(job, **kw):
    d = REPO_ROOT / "reports" / ".progress"
    d.mkdir(parents=True, exist_ok=True)
    line = json.dumps({"job": job, "t": round(time.time(), 1), **kw})
    (d / f"{job}.json").write_text(line + "\n")
    with open(d / f"{job}.jsonl", "a") as f:
        f.write(line + "\n")


def sha256(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--default", help="voice id to copy to web/audio/search-prompt.m4a and record as the default")
    ap.add_argument("--out", default=str(REPO_ROOT / "web" / "audio"), help="audio dir (default web/audio)")
    ap.add_argument("--no-manifest", action="store_true", help="determinism re-run: write clips only")
    a = ap.parse_args()
    out = pathlib.Path(a.out)
    (out / "voices").mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    progress("kokoro-render", stage="load-model", total=len(VOICES), done=0)

    import numpy as np, soundfile as sf, mlx.core as mx
    from huggingface_hub import snapshot_download
    from mlx_audio.tts.utils import load_model

    patterns = ["config.json", "kokoro-v1_0.safetensors"] + [f"voices/{v}.safetensors" for v in VOICES]
    path = pathlib.Path(snapshot_download(MODEL_ID, revision=MODEL_REVISION, allow_patterns=patterns))
    assert path.name == MODEL_REVISION, path
    model = load_model(path, model_type="kokoro")  # the snapshot folder is named by revision, so name the type
    t_load = time.time() - t0

    done, skipped, secs = [], [], {}
    with tempfile.TemporaryDirectory(prefix="kokoro-") as tmp:
        for i, v in enumerate(VOICES):
            if not (path / "voices" / f"{v}.safetensors").is_file():
                skipped.append(v)
                continue
            t1 = time.time()
            mx.random.seed(SEED)  # the vocoder draws noise; a fixed seed makes the render repeatable
            chunks = [np.array(r.audio, dtype=np.float32).reshape(-1)
                      for r in model.generate(text=TEXT, voice=v, speed=SPEED, lang_code=v[0])]
            raw = pathlib.Path(tmp) / f"{v}.wav"
            sf.write(str(raw), np.concatenate(chunks), model.sample_rate, subtype="FLOAT")
            dest = out / "voices" / f"kokoro-{v}.m4a"
            pa.post_process(raw, dest)
            secs[v] = round(time.time() - t1, 2)
            done.append(v)
            progress("kokoro-render", stage="render", total=len(VOICES), done=i + 1, voice=v, seconds=secs[v])
            print(f"{v}: {secs[v]} s  sha256 {sha256(dest)}", flush=True)

    if a.default:
        assert a.default in done, a.default
        import shutil
        shutil.copyfile(out / "voices" / f"kokoro-{a.default}.m4a", out / "search-prompt.m4a")

    if not a.no_manifest:
        pm = _load("prompt_manifest")
        from importlib.metadata import version
        model_files = {"config.json": sha256(path / "config.json"), "kokoro-v1_0.safetensors": sha256(path / "kokoro-v1_0.safetensors"),
                       **{f"voices/{v}.safetensors": sha256(path / "voices" / f"{v}.safetensors") for v in done}}
        info = {"author": "Kokoro-82M (hexgrad, Apache-2.0) via mlx-audio on Apple Silicon", "model_id": MODEL_ID, "model_revision": MODEL_REVISION,
                "model_files_sha256": model_files, "speed": SPEED, "mlx_seed": SEED, "skipped_voices": skipped,
                "postprocess": pa.DESCRIPTION + " (tools/prompt_audio_post.py)",
                "versions": {p: version(p) for p in ("mlx-audio", "mlx", "misaki", "numpy", "soundfile")}}
        files = {f"kokoro-{v}": pm.entry(out / "voices" / f"kokoro-{v}.m4a", author="Kokoro-82M via mlx-audio + ffmpeg",
                                         tool="mlx-audio Kokoro, tools/make-prompt-audio-kokoro.py", voice=v, speed=SPEED) for v in done}
        default = None
        if a.default:
            default = {"slug": f"kokoro-{a.default}", "file": "search-prompt.m4a", "voice": a.default,
                       "sha256": sha256(out / "search-prompt.m4a"), "bytes": (out / "search-prompt.m4a").stat().st_size,
                       "copied_from": f"voices/kokoro-{a.default}.m4a", "why": WHY_DEFAULT}
        pm.update(TEXT, "kokoro", info, files, default)

    total = time.time() - t0
    progress("kokoro-render", stage="done", total=len(VOICES), done=len(done), model_load_s=round(t_load, 1), total_s=round(total, 1),
             skipped=skipped, complete=True)
    print(json.dumps({"rendered": done, "skipped": skipped, "model_load_s": round(t_load, 1), "total_s": round(total, 1), "per_voice_s": secs}))


if __name__ == "__main__":
    main()
