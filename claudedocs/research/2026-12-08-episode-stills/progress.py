# @pocTriage  heartbeat helper (python port of ~/.claude/lib/progress.mjs contract)
import json, os, time
class Progress:
    def __init__(self, job, total, root="/Volumes/Local Files/Projects/kidsmedia/reports/.progress"):
        os.makedirs(root, exist_ok=True)
        self.p = os.path.join(root, job + ".json"); self.l = os.path.join(root, job + ".jsonl")
        self.job, self.total, self.t0 = job, total, time.time()
    def tick(self, done, **extra):
        s = {"job": self.job, "done": done, "total": self.total, "elapsedS": round(time.time() - self.t0, 1), "ts": time.time(), **extra}
        json.dump(s, open(self.p, "w")); open(self.l, "a").write(json.dumps(s) + "\n")
    def finish(self, **extra):
        self.tick(self.total, state="done", **extra)
