# @pocTriage: deterministic model-job builders for the full run (issue #25). Builds prompts and image lists only; no model runs here.
# listwise job: 12 candidate frames of ONE episode at 448 px -> top 3 + avoid list (schema constrained, short reasons).
# set job: per show-season chunk of <= 10 episodes, 3 candidates each -> one pick per episode (schema constrained).
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *

SYS_LIST = "You are a precise visual analyst for a children's TV library. Reply with JSON only."
SYS_SET = "You are an art director choosing one thumbnail per episode for a children's TV library. Reply with JSON only."
CHUNK = 10

def meta(ep):
    s = f'Show: {ep["showTitle"]} ({ep["year"]}), season {ep["season"]}. Episode {ep["episode"]}: "{ep["title"]}". Runtime {round(ep["durationS"]/60)} min.'
    return s + (f' (A double episode: episodes {ep["episode"]} to {ep["episodeEnd"]}.)' if ep.get("episodeEnd") else "")

LIST_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["top3", "avoid"],
  "properties": {"top3": {"type": "array", "minItems": 3, "maxItems": 3, "items": {"type": "object", "additionalProperties": False, "required": ["image", "reason"],
      "properties": {"image": {"type": "integer", "minimum": 1, "maximum": 36}, "reason": {"type": "string", "maxLength": 100}}}},
    "avoid": {"type": "array", "maxItems": 12, "items": {"type": "integer", "minimum": 1, "maximum": 36}}}}

def list_prompt(ep, n):
    return (meta(ep) + f"\nThe {n} images are candidate screenshots from this one episode, in order: image 1 to image {n}.\n"
      "Pick the 3 best frames to represent this episode on a poster grid, best first. Prefer frames that show something unique to this episode given its title "
      "(its villain, location, event, props), that are sharp and well composed with a clear subject, and that are kid-friendly. "
      "Never pick title cards, credits, logos, blank or near-black frames. 'avoid' lists the image numbers that are cards, blank or unusable. Keep each reason under 12 words.")

def set_schema(n):
    return {"type": "object", "additionalProperties": False, "required": ["picks"], "properties": {"picks": {"type": "array", "minItems": n, "maxItems": n, "items": {
      "type": "object", "additionalProperties": False, "required": ["episode", "choice", "reason"],
      "properties": {"episode": {"type": "integer", "minimum": 1, "maximum": n}, "choice": {"type": "string", "enum": ["A", "B", "C"]}, "reason": {"type": "string", "maxLength": 100}}}}}}

def chunks_of(eps):
    """Balanced chunks in air order, each <= CHUNK episodes (23 episodes -> 8, 8, 7 rather than 10, 10, 3)."""
    k = max(1, math.ceil(len(eps) / CHUNK)); base, extra = divmod(len(eps), k); out, i = [], 0
    for j in range(k):
        n = base + (1 if j < extra else 0); out.append(eps[i:i + n]); i += n
    return out

def parse_output(out):
    if out is None: return None
    t = out.split("</think>")[-1].strip()
    try: return json.loads(t)
    except Exception: return None

def list_jobs(unit_eps, cand):
    jobs = []
    for ep in unit_eps:
        c = cand.get(ep["id"])
        if not c or c["keptCount"] < 4: continue
        ims = [x["file"] for x in c["candidates"]]
        jobs.append(dict(id=f"list448_{ep['id']}", system=SYS_LIST, prompt=list_prompt(ep, len(ims)), images=ims, schema=LIST_SCHEMA,
                         reasoning_effort="off", max_tokens=450, temperature=0.0, meta={"kind": "list", "episode": ep["id"], "cids": [x["cid"] for x in c["candidates"]]}))
    return jobs

def top3(ep_id, cand, listcap):
    """Ordered candidate ids for the set-level call: the model's top 3 minus its own 'avoid' list, padded in time order."""
    cs = [x["cid"] for x in cand["candidates"]]; ids, avoid = [], set()
    p = parse_output(listcap["output"]) if listcap else None
    if p:
        avoid = {cs[i - 1] for i in p.get("avoid", []) if 1 <= i <= len(cs)}
        for t in p.get("top3", []):
            if 1 <= t["image"] <= len(cs) and cs[t["image"] - 1] not in ids and cs[t["image"] - 1] not in avoid: ids.append(cs[t["image"] - 1])
    base = min(cand["candidates"], key=lambda x: abs(x["t"] - cand["baselineT"]))["cid"]
    for c in [base] + cs:                                   # pad: the 35% frame first, then the rest in time order
        if len(ids) < 3 and c not in ids and c not in avoid: ids.append(c)
    for c in cs:
        if len(ids) < 3 and c not in ids: ids.append(c)
    return ids[:3], sorted(avoid)

def set_jobs(unit, unit_eps, cand, listcaps):
    jobs = []; T = {}
    for ep in unit_eps:
        c = cand.get(ep["id"])
        if c and c["keptCount"] >= 1: T[ep["id"]] = top3(ep["id"], c, listcaps.get(f"list448_{ep['id']}"))[0]
    for k, ch in enumerate(chunks_of([e for e in unit_eps if e["id"] in T])):
        e0 = ch[0]; files, desc = [], []
        for i, ep in enumerate(ch):
            ids = T[ep["id"]]; by = {x["cid"]: x["file"] for x in cand[ep["id"]]["candidates"]}
            files += [by[c] for c in ids]
            desc.append(f'EP {i+1}: "{ep["title"]}" (candidates {", ".join("ABC"[:len(ids)])})')
        head = (f'Show: {e0["showTitle"]} ({e0["year"]}), season {e0["season"]}. Below are {len(ch)} episodes. For each episode you get its candidate screenshots (A, B, C).\nEpisodes:\n' + "\n".join(desc))
        task = (f'\nChoose exactly ONE candidate per episode so that the finished set of {len(ch)} thumbnails is maximally differentiable: a viewer must be able to tell the {len(ch)} apart at a glance, '
                "so avoid picking frames that look alike (same character in the same pose, same room, same colour scheme) across episodes, and prefer the frame that shows what is unique to that episode given its title "
                "(distinct villain, location, event, props) over a generic hero shot. Never choose a title card, credits, or a blank or near-black frame. Keep each reason under 15 words.")
        jobs.append(dict(id=f"set448_{unit}_c{k}", system=SYS_SET, prompt=head + f"\nThe {len(files)} images are in order: EP 1 A, B, C, then EP 2 A, B, C, and so on up to EP {len(ch)}." + task,
                         images=files, schema=set_schema(len(ch)), reasoning_effort="off", max_tokens=900, temperature=0.0,
                         meta={"kind": "set", "unit": unit, "chunk": k, "episodes": [e["id"] for e in ch], "top3": {e["id"]: T[e["id"]] for e in ch}}))
    return jobs, T
