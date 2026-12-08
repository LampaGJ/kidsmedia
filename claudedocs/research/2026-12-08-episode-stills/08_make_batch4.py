# @pocTriage  deterministic: two-stage cost probe. (a) listwise over 12 frames with short reasons; (b) deterministic prune 12 -> 6
# (farthest-point on colour histogram, seeded by the sharpest frame) then listwise over 6 frames with short reasons.
import json, os, cv2, numpy as np
HERE = os.path.dirname(os.path.abspath(__file__)); TMP = "/tmp/kidsmedia-stills"
eps = json.load(open(f"{HERE}/candidates.json"))
SYS = "You are a precise visual analyst for a children's TV library. Reply with JSON only."
SCHEMA = {"type": "object", "additionalProperties": False, "required": ["top3", "avoid"], "properties": {"top3": {"type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "object", "additionalProperties": False, "required": ["image", "reason"], "properties": {"image": {"type": "integer", "minimum": 1, "maximum": 12}, "reason": {"type": "string", "maxLength": 50}}}}, "avoid": {"type": "array", "maxItems": 12, "items": {"type": "integer", "minimum": 1, "maximum": 12}}}}
def prompt(ep, n):
    return (f'Show: {ep["show"]} ({ep["year"]}). Episode {ep["episode"]}: "{ep["title"]}". Runtime {round(ep["durationS"]/60)} min.\nThe {n} images are candidate screenshots from this one episode, in order: image 1 to image {n}.\n'
      "Pick the 3 best frames to represent this episode on a poster grid, best first. Prefer frames that show something unique to this episode given its title (its villain, location, event, props), that are sharp and well composed with a clear subject, and that are kid-friendly. "
      "Never pick title cards, credits, logos, blank or near-black frames. Reasons: at most 8 words. 'avoid' lists the image numbers that are cards, blank or unusable.")
def hist(f):
    im = cv2.resize(cv2.imread(f), (96, 54)); h = cv2.calcHist([cv2.cvtColor(im, cv2.COLOR_BGR2HSV)], [0, 1, 2], None, [8, 4, 4], [0, 180, 0, 256, 0, 256]).flatten(); return h / h.sum()
jobs = []
for ep in eps:
    c12 = ep["candidates"]; ims12 = [f"{TMP}/v448/{ep['key']}/{c['id']}.jpg" for c in c12]
    jobs.append(dict(id=f"short12_{ep['key']}", system=SYS, prompt=prompt(ep, 12), images=ims12, schema=SCHEMA, reasoning_effort="off", max_tokens=300, temperature=0.0, meta={"kind": "list", "n": 12, "key": ep["key"], "ids": [c["id"] for c in c12]}))
    H = [hist(c["file"]) for c in c12]; first = int(np.argmax([c["lap"] for c in c12])); keep = [first]
    while len(keep) < 6: keep.append(max((i for i in range(12) if i not in keep), key=lambda i: min(1 - np.minimum(H[i], H[k]).sum() for k in keep)))
    keep.sort(); sub = [c12[i] for i in keep]
    jobs.append(dict(id=f"prune6_{ep['key']}", system=SYS, prompt=prompt(ep, 6), images=[f"{TMP}/v448/{ep['key']}/{c['id']}.jpg" for c in sub], schema={**SCHEMA}, reasoning_effort="off", max_tokens=300, temperature=0.0, meta={"kind": "list", "n": 6, "key": ep["key"], "ids": [c["id"] for c in sub]}))
open(f"{TMP}/jobs_batch4.jsonl", "w").write("\n".join(json.dumps(j) for j in jobs) + "\n"); print(len(jobs))
