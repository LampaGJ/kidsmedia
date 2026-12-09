# @pocTriage: sets a dev-stub profile's recents to N titles for the #30 simulator checks only (no media or Pi touched).
import json, subprocess, sys, time
prof, n = sys.argv[1], int(sys.argv[2])
def curl(args):
    return subprocess.run(["curl", "-s"] + args, capture_output=True, text=True, check=True).stdout
base = "http://127.0.0.1:8099/state/v1/profiles/%s" % prof
state = json.loads(curl([base + "/state"]))["entries"]
lib = json.load(open("/tmp/kidsmedia-art/pi-library.json"))
titles = [("show", s["id"], s["seasons"][0]["episodes"][0]["path"]) for s in lib["shows"]] + [("movie", m["id"], m["files"][0]["path"]) for m in lib["movies"][:12]]
now = int(time.time() * 1000) + 30000
ents = {}
for k, e in state.items():
    if k.startswith("recent:") and e.get("v") is not None:
        ents[k] = {"v": None, "at": now}
for i, (kind, id_, path) in enumerate(titles[:n]):
    ents["recent:%s:%s" % (kind, id_)] = {"v": {"t": int(time.time()) - i * 10, "p": path}, "at": now + 1000 + i}
curl(["-X", "POST", "-H", "content-type: application/json", "-d", json.dumps({"entries": ents}), base + "/merge"])
print(prof, "recents set to", min(n, len(titles)))
