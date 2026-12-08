# @pocTriage  deterministic: builds model jobs (prompts + resized image variants). No model runs here.
# usage: 03_make_jobs.py batch1  -> /tmp/kidsmedia-stills/jobs_batch1.jsonl
import json, os, sys
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); TMP = "/tmp/kidsmedia-stills"

def variant(src, key, cid, w):
    out = f"{TMP}/v{w}/{key}/{cid}.jpg"
    if not os.path.exists(out):
        os.makedirs(os.path.dirname(out), exist_ok=True)
        im = Image.open(src); ww = min(w, im.width); im.resize((ww, round(im.height * ww / im.width)), Image.LANCZOS).save(out, quality=90)
    return out

SYS = "You are a precise visual analyst for a children's TV library. Reply with JSON only."
def meta(ep): return f'Show: {ep["show"]} ({ep["year"]}). Episode {ep["episode"]}: "{ep["title"]}". Runtime {round(ep["durationS"]/60)} min.'

SCORE_SCHEMA = {"type": "object", "additionalProperties": False,
  "required": ["characters", "setting", "onscreenText", "action", "unique", "clarity", "notCard", "kidSafe"],
  "properties": {**{k: {"type": "string", "maxLength": 100} for k in ("characters", "setting", "onscreenText", "action")},
                 **{k: {"type": "integer", "minimum": 0, "maximum": 10} for k in ("unique", "clarity", "notCard", "kidSafe")}}}
def perframe_prompt(ep):
    return (meta(ep) + "\nThe image is one candidate screenshot from this episode. Fill the JSON.\n"
      "characters: who is visible (name them if you recognise them, else a short visual description). setting: the place. onscreenText: exact visible words, or empty. action: one short phrase.\n"
      "Scores are integers 0-10: unique = how strongly this frame shows something distinctive to THIS episode given its title (its villain, location, event), not generic to the show; "
      "clarity = sharp, well lit, subject easy to read; notCard = 10 for a real scene, 0 for a title card, credits, logo or blank frame; kidSafe = 10 if fine for young children, 0 if scary or violent.")

LIST_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["top3", "avoid"],
  "properties": {"top3": {"type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "object", "additionalProperties": False, "required": ["image", "reason"],
      "properties": {"image": {"type": "integer", "minimum": 1, "maximum": 36}, "reason": {"type": "string", "maxLength": 160}}}},
    "avoid": {"type": "array", "maxItems": 12, "items": {"type": "integer", "minimum": 1, "maximum": 36}}}}
def list_prompt(ep, n):
    return (meta(ep) + f"\nThe {n} images are candidate screenshots from this one episode, in order: image 1 to image {n}.\n"
      "Pick the 3 best frames to represent this episode on a poster grid, best first. Prefer frames that show something unique to this episode given its title "
      "(its villain, location, event, props), that are sharp and well composed with a clear subject, and that are kid-friendly. "
      "Never pick title cards, credits, logos, blank or near-black frames. 'avoid' lists the image numbers that are cards, blank or unusable.")

def main():
    eps = json.load(open(f"{HERE}/candidates.json")); jobs = []
    def add(**j): jobs.append(j)
    # 1. listwise at 448 for all
    for ep in eps:
        ims = [variant(c["file"], ep["key"], c["id"], 448) for c in ep["candidates"]]
        add(id=f"list448_{ep['key']}", system=SYS, prompt=list_prompt(ep, len(ims)), images=ims, schema=LIST_SCHEMA, reasoning_effort="off", max_tokens=400, temperature=0.0, meta={"kind": "list", "size": 448, "key": ep["key"], "ids": [c["id"] for c in ep["candidates"]]})
    # 2. per-frame at 448 for all
    for ep in eps:
        for c in ep["candidates"]:
            add(id=f"pf448_{ep['key']}_{c['id']}", system=SYS, prompt=perframe_prompt(ep), images=[variant(c["file"], ep["key"], c["id"], 448)], schema=SCORE_SCHEMA, reasoning_effort="off", max_tokens=300, temperature=0.0, meta={"kind": "pf", "size": 448, "key": ep["key"], "cid": c["id"]})
    # 3. listwise at 672 for all
    for ep in eps:
        ims = [variant(c["file"], ep["key"], c["id"], 672) for c in ep["candidates"]]
        add(id=f"list672_{ep['key']}", system=SYS, prompt=list_prompt(ep, len(ims)), images=ims, schema=LIST_SCHEMA, reasoning_effort="off", max_tokens=400, temperature=0.0, meta={"kind": "list", "size": 672, "key": ep["key"], "ids": [c["id"] for c in ep["candidates"]]})
    # 4. per-frame resolution sweep (672, 896) on one Batman + one Bluey episode
    sweep = ["s-batman-the-animated-series-s01e03", "s-bluey-s01e04"]
    for w in (672, 896):
        for ep in [e for e in eps if e["key"] in sweep]:
            for c in ep["candidates"]:
                add(id=f"pf{w}_{ep['key']}_{c['id']}", system=SYS, prompt=perframe_prompt(ep), images=[variant(c["file"], ep["key"], c["id"], w)], schema=SCORE_SCHEMA, reasoning_effort="off", max_tokens=300, temperature=0.0, meta={"kind": "pf", "size": w, "key": ep["key"], "cid": c["id"]})
    # 5. listwise at 896 on 4 episodes
    for ep in [e for e in eps if e["key"] in sweep + ["s-batman-the-animated-series-s01e06", "s-bluey-s01e08"]]:
        ims = [variant(c["file"], ep["key"], c["id"], 896) for c in ep["candidates"]]
        add(id=f"list896_{ep['key']}", system=SYS, prompt=list_prompt(ep, len(ims)), images=ims, schema=LIST_SCHEMA, reasoning_effort="off", max_tokens=400, temperature=0.0, meta={"kind": "list", "size": 896, "key": ep["key"], "ids": [c["id"] for c in ep["candidates"]]})
    # 6. determinism repeats + unconstrained (prompt-only JSON, no schema) reliability probe
    ep = [e for e in eps if e["key"] == sweep[0]][0]
    for c in ep["candidates"][:6]:
        j = dict(next(x for x in jobs if x["id"] == f"pf448_{ep['key']}_{c['id']}")); j["id"] += "_rep"; add(**j)
    for c in ep["candidates"]:
        j = dict(next(x for x in jobs if x["id"] == f"pf448_{ep['key']}_{c['id']}")); j["id"] = j["id"].replace("pf448", "pfnoschema448"); j.pop("schema"); j["prompt"] += "\nReturn ONLY a JSON object with keys characters, setting, onscreenText, action, unique, clarity, notCard, kidSafe."; add(**j)
    out = f"{TMP}/jobs_batch1.jsonl"; open(out, "w").write("\n".join(json.dumps(j) for j in jobs) + "\n")
    print(len(jobs), "jobs ->", out)
main()
