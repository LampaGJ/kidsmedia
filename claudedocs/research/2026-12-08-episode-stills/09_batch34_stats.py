# @pocTriage  deterministic consumer: thinking-mode probe (batch3) and two-stage prune probe (batch4) -> results/tables_extra.md
import json, glob, re, statistics as st, os
HERE = os.path.dirname(os.path.abspath(__file__))
def parse(o):
    t = (o or "").split("</think>")[-1].strip()
    try: return json.loads(t)
    except Exception:
        m = re.search(r"\{.*\}", t, re.S)
        try: return json.loads(m.group(0)) if m else None
        except Exception: return None
def load(pat): return {json.load(open(f))["jobId"]: json.load(open(f)) for f in glob.glob(f"{HERE}/captures/{pat}")}
b1, b3, b4 = load("batch1/list448_*.json"), load("batch3/*.json"), load("batch4/*.json")
def top(c, ids, n=3):
    p = parse(c["output"]); return [ids[t["image"] - 1] for t in p["top3"][:n]] if p else None
L = ["# Extra tables (09_batch34_stats.py)\n", "## T6 thinking mode (reasoning_effort=low, no schema, max 1800 tokens) vs schema + thinking off, listwise 12 frames at 448\n", "| episode | wall s | gen tokens | JSON parsed |", "|---|---|---|---|"]
for k, c in sorted(b3.items()): L.append(f"| {k.replace('think448_', '')} | {c['wallS']} | {c['genTokens']} | {parse(c['output']) is not None} |")
L.append(f"\nthinking: {sum(1 for c in b3.values() if parse(c['output']))}/{len(b3)} parsed, mean wall {st.mean(c['wallS'] for c in b3.values()):.1f} s (schema/off: {st.mean(c['wallS'] for c in b1.values()):.1f} s)\n")
L += ["## T7 two-stage probe: listwise with short reasons (<=8 words)\n", "| variant | n | images | mean wall s | mean prompt tok | mean gen tok | parsed |", "|---|---|---|---|---|---|---|"]
res = {}
for pre, n in (("short12", 12), ("prune6", 6)):
    cs = [c for k, c in b4.items() if k.startswith(pre)]
    L.append(f"| {pre} | {len(cs)} | {n} | {st.mean(c['wallS'] for c in cs):.2f} | {st.mean(c['promptTokens'] for c in cs):.0f} | {st.mean(c['genTokens'] for c in cs):.0f} | {sum(1 for c in cs if parse(c['output']))}/{len(cs)} |")
    res[pre] = {k.split("_", 1)[1]: top(c, c["meta"]["ids"]) for k, c in b4.items() if k.startswith(pre)}
base = {k.replace("list448_", ""): top(c, c["meta"]["ids"]) for k, c in b1.items()}
n = len(base); top1 = lambda d, k: (d.get(k) or [None])[0]
L += ["\n## T8 agreement of the chosen frame (same frame id)\n",
      f"- short12 top-1 equals long-reason list448 top-1: {sum(top1(res['short12'], k) == top1(base, k) for k in base)}/{n}",
      f"- prune6 top-1 equals short12 top-1: {sum(top1(res['prune6'], k) == top1(res['short12'], k) for k in base)}/{n}",
      f"- prune6 top-1 is inside the short12 top-3: {sum(top1(res['prune6'], k) in (res['short12'].get(k) or []) for k in base)}/{n}",
      f"- short12 top-1 survived the prune to 6 frames (was kept): {sum(top1(res['short12'], k) in [c for c in b4['prune6_' + k]['meta']['ids']] for k in base)}/{n}"]
open(f"{HERE}/results/tables_extra.md", "w").write("\n".join(L)); print("\n".join(L))
