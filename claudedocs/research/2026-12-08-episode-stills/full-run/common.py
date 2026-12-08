# @pocTriage: shared helpers for the full-library episode-still run (issue #25): paths, heartbeat, markers, histogram feature.
# Deterministic code only. Run with: /Volumes/Models/venvs/qwen4-mlxvlm/bin/python -I <script>
import hashlib, json, os, threading, time, datetime

REPO = "/Volumes/Local Files/Projects/kidsmedia"
FR = REPO + "/claudedocs/research/2026-12-08-episode-stills/full-run"
SCRATCH = "/Volumes/Local Files/kidsmedia-stills-scratch"     # >60 GB free (checked with df); deleted at the end
OUTDIR = "/Volumes/Media/KidsMedia/stills-full"
PROGRESS_DIR = REPO + "/reports/.progress"
PILOT_DIR = "/Volumes/Media/KidsMedia/artwork-stills"
LIBRARY = "/tmp/kidsmedia-web-build/library.json"
ROOTS = ["/Volumes/Media/KidsMedia/Videos", "/Volumes/Process/KidsMedia-overflow/Videos"]
PYTHON = "/Volumes/Models/venvs/qwen4-mlxvlm/bin/python"


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for c in iter(lambda: f.read(1 << 20), b""):
            h.update(c)
    return h.hexdigest()


def sha256_text(s):
    return hashlib.sha256(s.encode()).hexdigest()


def canon(o):
    return json.dumps(o, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def write_artifact(path, obj, stage, count):
    """JSON artifact whose last key is the completeness marker {"complete":true,"stage":n,"count":N}."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    o = dict(obj)
    o["end"] = {"complete": True, "stage": stage, "count": count}
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(o, f, indent=1, ensure_ascii=False)
    os.replace(tmp, path)


def is_complete(path):
    try:
        return bool(json.load(open(path)).get("end", {}).get("complete"))
    except Exception:
        return False


class Progress:
    """Python port of ~/.claude/lib/progress.mjs: reports/.progress/<job>.json (latest) + <job>.jsonl (history).
    A daemon thread re-emits the latest state every `beat` seconds so a long single call never goes silent for 30 s."""

    def __init__(self, job, total=None, beat=15):
        os.makedirs(PROGRESS_DIR, exist_ok=True)
        self.job, self.total, self.t0 = job, total, time.time()
        self.latest = os.path.join(PROGRESS_DIR, job + ".json")
        self.hist = os.path.join(PROGRESS_DIR, job + ".jsonl")
        self.done_n, self.extra, self.lock, self.stop = 0, {}, threading.Lock(), False
        self._write()
        threading.Thread(target=self._beat, args=(beat,), daemon=True).start()

    def _write(self, phase=None):
        with self.lock:
            el = time.time() - self.t0
            rate = self.done_n / max(el, 0.001)
            rec = {"ts": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"), "job": self.job,
                   "done": self.done_n, "total": self.total,
                   "pct": round(self.done_n / self.total * 100, 1) if self.total else None,
                   "rate_per_s": round(rate, 3), "eta_s": round((self.total - self.done_n) / rate) if self.total and rate else None,
                   "elapsed_s": round(el), **self.extra}
            if phase:
                rec["phase"] = phase
            line = json.dumps(rec)
            open(self.latest, "w").write(line + "\n")
            open(self.hist, "a").write(line + "\n")

    def _beat(self, s):
        while not self.stop:
            time.sleep(s)
            if not self.stop:
                self._write()

    def tick(self, done, **extra):
        self.done_n = done
        self.extra = extra or self.extra
        self._write()

    def finish(self, **extra):
        self.stop = True
        self.done_n = self.total if self.total is not None else self.done_n
        self.extra = extra
        self._write("done")


# -- image features (same as the pilot: 8x4x4 HSV histogram of a 96x54 thumbnail) --
def hist_feature(img_bgr):
    import cv2
    small = cv2.resize(img_bgr, (96, 54), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    h = cv2.calcHist([hsv], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256]).flatten()
    return h / h.sum()


def hist_sim(a, b):
    import numpy as np
    return float(np.minimum(a, b).sum())


def mean_pairwise(hs):
    n = len(hs)
    if n < 2:
        return None
    tot = [hist_sim(hs[i], hs[j]) for i in range(n) for j in range(i + 1, n)]
    return sum(tot) / len(tot)


def unit_slug(show_id, season):
    return "%s__s%02d" % (show_id, season)
