# @pocTriage  deterministic: pilot episode list (first 10 eps of Batman TAS S1 and Bluey S1) from library.json
import json, os, subprocess, sys
LIB = "/tmp/kidsmedia-web-build/library.json"
ROOT = "/Volumes/Media/KidsMedia/Videos"
out = []
d = json.load(open(LIB))
for show in d["shows"]:
    if show["title"] not in ("Batman: The Animated Series", "Bluey"):
        continue
    s1 = [s for s in show["seasons"] if s["number"] == 1][0]
    skipped = []
    n = 0
    for e in sorted(s1["episodes"], key=lambda e: e["episode"]):
        if n >= 10: break
        p = os.path.join(ROOT, e["path"])
        if not os.path.exists(p):
            p2 = p.replace("Batman: The", "Batman_ The")
            p = p2 if os.path.exists(p2) else p
        dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p], capture_output=True, text=True).stdout.strip() or 0)
        if dur < 60:
            print("SKIP short/broken file", p, dur); skipped.append({"path": p, "durationS": dur}); continue
        n += 1
        out.append({"show": show["title"], "season": 1, "episode": e["episode"], "title": e["title"], "year": e.get("year"),
                    "runtimeMin": e.get("durationMin"), "durationS": round(dur, 1), "path": p, "exists": os.path.exists(p),
                    "key": f"{show['id']}-s01e{e['episode']:02d}"})
json.dump(out, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "pilot_manifest.json"), "w"), indent=1)
for o in out: print(o["key"], o["title"], o["durationS"], o["exists"])
