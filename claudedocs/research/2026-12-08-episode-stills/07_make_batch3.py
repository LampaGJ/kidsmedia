# @pocTriage  deterministic: thinking-mode probe jobs (listwise, reasoning_effort=low, no schema, prompt-only JSON) on 6 episodes.
import json
TMP = "/tmp/kidsmedia-stills"; jobs = [json.loads(l) for l in open(f"{TMP}/jobs_batch1.jsonl")]
keep = ["s-batman-the-animated-series-s01e01", "s-batman-the-animated-series-s01e03", "s-batman-the-animated-series-s01e06", "s-bluey-s01e04", "s-bluey-s01e08", "s-bluey-s01e10"]
out = []
for j in jobs:
    if j["id"].startswith("list448_") and j["meta"]["key"] in keep:
        j = dict(j); j["id"] = j["id"].replace("list448_", "think448_"); j.pop("schema"); j["reasoning_effort"] = "low"; j["max_tokens"] = 1800
        j["prompt"] += '\nAfter thinking, answer with ONLY this JSON: {"top3": [{"image": <int>, "reason": "<under 15 words>"}, x3], "avoid": [<ints>]}'
        out.append(j)
open(f"{TMP}/jobs_batch3.jsonl", "w").write("\n".join(json.dumps(j) for j in out) + "\n"); print(len(out))
