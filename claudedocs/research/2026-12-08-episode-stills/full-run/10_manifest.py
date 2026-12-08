# @pocTriage: deterministic episode manifest for the full run (issue #25). In: library.json (tools/build-site.py output) and the video roots.
# Out: episodes.json = every episode with id, show, season, episode, title, year, absolute path, ffprobe facts, status, unit order.
# Episode id = <show id>-s<SS>e<EE>, the key the stills.json contract uses (same as the 20 pilot stills).
import json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

STUB_S = 30.0   # shorter than this = broken file, no still (Batman S1E10 is 3.6 s)

def probe(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                        "stream=width,height,sample_aspect_ratio,avg_frame_rate,codec_name:format=duration,size",
                        "-of", "json", path], capture_output=True, text=True)
    try:
        j = json.loads(r.stdout); s = j["streams"][0]; f = j["format"]
        return {"durationS": round(float(f["duration"]), 2), "width": s["width"], "height": s["height"],
                "sar": s.get("sample_aspect_ratio", "1:1"), "fps": s.get("avg_frame_rate"), "codec": s.get("codec_name"), "bytes": int(f["size"])}
    except Exception as e:
        return {"error": repr(e)}

def resolve(rel):
    for root in ROOTS:
        p = os.path.join(root, rel)
        if os.path.exists(p):
            return p
    return None

def main():
    lib = json.load(open(LIBRARY)); eps = []
    for sh in lib["shows"]:
        for se in sh["seasons"]:
            for e in se["episodes"]:
                path = resolve(e["path"])
                epn, keyed = e.get("episode"), "library"
                if epn is None and se["number"] is not None:      # Wile E. Coyote files are named "(Ep. 13)"; build-site leaves episode null for them
                    m = re.search(r"\(Ep\. (\d+)\)", e["path"])
                    if m: epn, keyed = int(m.group(1)), "filename"
                eid = None if (se["number"] is None or epn is None) else "%s-s%02de%02d" % (sh["id"], se["number"], epn)
                eps.append({"id": eid, "keyed": keyed if eid else None, "show": sh["id"], "showTitle": sh["title"], "season": se["number"], "episode": epn,
                            "episodeEnd": e.get("episodeEnd"), "title": e["title"], "year": e.get("year") or sh.get("year"),
                            "rel": e["path"], "path": path})
    with ThreadPoolExecutor(8) as ex:
        probes = list(ex.map(lambda x: probe(x["path"]) if x["path"] else {"error": "file not found"}, eps))
    for x, p in zip(eps, probes):
        x.update(p)
        if x["id"] is None: x["status"] = "no-key"          # season or episode number missing: build-site cannot match a still
        elif "error" in p: x["status"] = "unreadable"
        elif p["durationS"] < STUB_S: x["status"] = "stub"
        else: x["status"] = "ok"
    run = {}
    for x in eps:
        run[x["show"]] = run.get(x["show"], 0) + (x.get("durationS") or 0)
    order = sorted(run, key=lambda s: (run[s], s))                 # cheapest show first
    for x in eps:
        x["showRank"] = order.index(x["show"])
    eps = sorted(eps, key=lambda x: (x["showRank"], x["season"] if x["season"] is not None else 99, x["episode"] if x["episode"] is not None else 999, x["rel"]))
    summary = {"library": LIBRARY, "librarySha256": sha256_file(LIBRARY), "episodes": len(eps),
               "byStatus": {s: sum(1 for x in eps if x["status"] == s) for s in sorted({x["status"] for x in eps})},
               "showOrder": [{"show": s, "runtimeH": round(run[s] / 3600, 2), "episodes": sum(1 for x in eps if x["show"] == s)} for s in order]}
    write_artifact(FR + "/episodes.json", {"summary": summary, "episodes": eps}, 0, len(eps))
    print(json.dumps(summary, indent=1))
    print("total runtime h", round(sum(run.values()) / 3600, 1))
    for x in eps:
        if x["status"] != "ok": print(x["status"], x["id"], x["rel"], x.get("durationS"))
    from collections import Counter
    print(Counter((x.get("width"), x.get("height"), x.get("sar")) for x in eps if x["status"] == "ok").most_common(12))

main()
