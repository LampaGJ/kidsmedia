# @pocTriage  deterministic: builds set-level jobs (per show: top-3 listwise candidates per episode -> choose one frame per episode). No model runs here.
import json, os, re, glob, sys
from PIL import Image, ImageDraw, ImageFont
HERE = os.path.dirname(os.path.abspath(__file__)); TMP = "/tmp/kidsmedia-stills"
sys.path.insert(0, HERE)
eps = json.load(open(f"{HERE}/candidates.json")); EP = {e["key"]: e for e in eps}
caps = {os.path.basename(f)[:-5]: json.load(open(f)) for f in glob.glob(f"{HERE}/captures/batch1/list448_*.json")}
SYS = "You are an art director choosing one thumbnail per episode for a children's TV library. Reply with JSON only."
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["picks"], "properties": {"picks": {"type": "array", "minItems": 10, "maxItems": 10, "items": {
  "type": "object", "additionalProperties": False, "required": ["episode", "choice", "reason"],
  "properties": {"episode": {"type": "integer", "minimum": 1, "maximum": 10}, "choice": {"type": "string", "enum": ["A", "B", "C"]}, "reason": {"type": "string", "maxLength": 100}}}}}}
def top3(key):
    out = caps[f"list448_{key}"]["output"]; p = json.loads(out.split("</think>")[-1]); ids = []
    for t in p["top3"]:
        c = EP[key]["candidates"][t["image"] - 1]["id"]
        if c not in ids: ids.append(c)
    for c in EP[key]["candidates"]:  # pad if the model repeated a pick
        if len(ids) < 3 and c["id"] not in ids: ids.append(c["id"])
    return ids[:3]
def variant(key, cid, w):
    src = [c["file"] for c in EP[key]["candidates"] if c["id"] == cid][0]; out = f"{TMP}/v{w}/{key}/{cid}.jpg"
    if not os.path.exists(out):
        os.makedirs(os.path.dirname(out), exist_ok=True); im = Image.open(src); ww = min(w, im.width); im.resize((ww, round(im.height * ww / im.width)), Image.LANCZOS).save(out, quality=90)
    return out
font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 22)
def sheet(show, rows):  # rows: [(epnum, [files])] -> one labelled image, one row per episode
    cw = 320; ch = 200; im = Image.new("RGB", (3 * cw + 90, len(rows) * ch), (20, 20, 20)); d = ImageDraw.Draw(im)
    for r, (n, files) in enumerate(rows):
        d.text((6, r * ch + 80), f"EP {n}", fill=(255, 255, 0), font=font)
        for c, f in enumerate(files):
            t = Image.open(f).convert("RGB").resize((cw - 4, ch - 4)); im.paste(t, (90 + c * cw, r * ch + 2)); d.text((94 + c * cw, r * ch + 4), "ABC"[c], fill=(255, 255, 0), font=font)
    out = f"{TMP}/sheet_{re.sub(r'[^a-z0-9]+', '-', show.lower())}.jpg"; im.save(out, quality=88); return out
jobs = []
for show in ("Batman: The Animated Series", "Bluey"):
    keys = [e["key"] for e in eps if e["show"] == show]; sl = re.sub(r"[^a-z0-9]+", "-", show.lower()); T = {k: top3(k) for k in keys}
    head = (f'Show: {show} ({EP[keys[0]]["year"]}), season 1. Below are 10 episodes. For each episode you get 3 candidate screenshots (A, B, C).\nEpisodes:\n' +
            "\n".join(f'EP {i+1}: "{EP[k]["title"]}"' for i, k in enumerate(keys)))
    task = ("\nChoose exactly ONE candidate per episode so that the finished set of 10 thumbnails is maximally differentiable: a viewer must be able to tell the 10 apart at a glance, "
            "so avoid picking frames that look alike (same character in the same pose, same room, same colour scheme) across episodes, and prefer the frame that shows what is unique to that episode given its title "
            "(distinct villain, location, event, props) over a generic hero shot. Never choose a title card, credits, or a blank or near-black frame. Keep each reason under 15 words.")
    for w in (448, 672):
        files = [variant(k, c, w) for k in keys for c in T[k]]
        jobs.append(dict(id=f"set{w}_{sl}", system=SYS, prompt=head + "\nThe 30 images are in order: EP 1 A, B, C, then EP 2 A, B, C, and so on up to EP 10." + task, images=files, schema=SCHEMA, reasoning_effort="off", max_tokens=700, temperature=0.0,
                         meta={"kind": "set", "size": w, "show": show, "keys": keys, "top3": T}))
    sh = sheet(show, [(i + 1, [variant(k, c, 448) for c in T[k]]) for i, k in enumerate(keys)])
    jobs.append(dict(id=f"setsheet_{sl}", system=SYS, prompt=head + "\nThe single image is a contact sheet: one row per episode (labelled EP n), columns A, B, C." + task, images=[sh], schema=SCHEMA, reasoning_effort="off", max_tokens=700, temperature=0.0,
                     meta={"kind": "set", "size": "sheet", "show": show, "keys": keys, "top3": T}))
open(f"{TMP}/jobs_batch2.jsonl", "w").write("\n".join(json.dumps(j) for j in jobs) + "\n"); print(len(jobs), "jobs")
