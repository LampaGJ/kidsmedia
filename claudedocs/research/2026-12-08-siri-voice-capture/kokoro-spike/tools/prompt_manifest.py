#!/usr/bin/env python3
# @pocTriage Shared writer for web/audio/MANIFEST.json, used by both prompt generators
# (tools/make-prompt-audio.sh -> `macos` subcommand, tools/make-prompt-audio-kokoro.py -> update()).
# Each generator rewrites only its own section; the file is deterministic (sorted keys, no timestamps).
# Usage: python3 -I tools/prompt_manifest.py macos <voice-slug> <default-slug> <text> <rate_wpm> <slug=Full Name>...
import hashlib, json, pathlib, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent / "web" / "audio"
MANIFEST = ROOT / "MANIFEST.json"


def sha(p):
    return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()


def entry(p, **extra):
    p = pathlib.Path(p)
    return {"sha256": sha(p), "bytes": p.stat().st_size, "file": str(p.relative_to(ROOT)), **extra}


def load():
    return json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}


def update(text, generator, generator_info, files, default=None):
    """Replace this generator's files and info; keep every other generator's. `default` replaces the default block."""
    m = load()
    if "candidates" in m:  # the first-generation layout (macOS only): drop it, the macOS run rewrites it
        m = {}
    m["text"] = text
    m.setdefault("generators", {})[generator] = generator_info
    keep = {k: v for k, v in m.get("files", {}).items() if v.get("generator") != generator}
    keep.update({k: {**v, "generator": generator} for k, v in files.items()})
    m["files"] = keep
    if default is not None:
        m["default"] = default
    elif "default" in m:  # re-hash the live search-prompt.m4a, the default's bytes may have changed
        m["default"].update(sha256=sha(ROOT / "search-prompt.m4a"), bytes=(ROOT / "search-prompt.m4a").stat().st_size)
    MANIFEST.write_text(json.dumps(m, indent=1, sort_keys=True) + "\n")
    return m


if __name__ == "__main__":
    cmd, slug_default, text, rate, *pairs = sys.argv[1:]
    assert cmd == "macos"
    voices = dict(p.split("=", 1) for p in pairs)
    files = {k: entry(ROOT / "voices" / f"{k}.m4a", author="macOS say + ffmpeg", tool="say -r %s, then tools/prompt_audio_post.py (ffmpeg)" % rate,
                      voice=v, rate_wpm=int(rate)) for k, v in sorted(voices.items())}
    default = None
    if slug_default != "-":  # "-" = this run left search-prompt.m4a alone (another generator owns the default)
        default = {"slug": slug_default, "file": "search-prompt.m4a", "voice": voices[slug_default], "sha256": sha(ROOT / "search-prompt.m4a"),
                   "bytes": (ROOT / "search-prompt.m4a").stat().st_size, "why": "macOS Samantha, copied by make-prompt-audio.sh"}
    m = update(text, "macos-say", {"author": "macOS say + ffmpeg", "rate_wpm": int(rate)}, files, default)
    print(json.dumps(m["default"]))
