# @pocTriage: reads the Shortcuts app's own App Intents metadata (the 15 library-management actions the `shortcuts` command does not expose) and writes actions.json, attributes.json and entities.json, deterministically (sorted keys, no times) with the SHA-256 of the input recorded.
# Usage: python3 -I extract-actions.py /System/Applications/Shortcuts.app/Contents/Resources/Metadata.appintents/extract.actionsdata <out-dir>
import hashlib, json, sys, os

src, out = sys.argv[1], sys.argv[2]
raw = open(src, "rb").read()
d = json.loads(raw)
meta = {"source": src, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)}

def text(x):
    return (x.get("key") or x.get("defaultValue") or "") if isinstance(x, dict) else str(x or "")

def vtype(vt):
    kind = next(iter(vt)) if vt else "?"
    inner = json.dumps(vt[kind], sort_keys=True) if kind in vt else ""
    return {"kind": kind, "detail": inner[:90]}

actions = []
for k, a in sorted(d["actions"].items()):
    actions.append({
        "id": k,
        "workflowActionIdentifier": "com.apple.shortcuts." + k,
        "title": text(a.get("title")),
        "description": text((a.get("descriptionMetadata") or {}).get("descriptionText")),
        "openAppWhenRun": a.get("openAppWhenRun"),
        "authenticationPolicy": a.get("authenticationPolicy"),
        "isDiscoverable": a.get("isDiscoverable"),
        "parameters": [{"name": p.get("name"), **vtype(p.get("valueType") or {})} for p in a.get("parameters", [])],
    })
attributes = {}
for e in d["enums"]:
    attributes[e["identifier"]] = [{"id": c.get("identifier"), "title": text(((c.get("displayRepresentation") or {}).get("title")))} for c in e.get("cases", [])]
entities = {"entities": sorted(d["entities"].keys()), "queries": sorted(d["queries"].keys())}

os.makedirs(out, exist_ok=True)
for name, body in (("actions.json", {"input": meta, "count": len(actions), "actions": actions, "complete": True}),
                   ("attributes.json", {"input": meta, "enums": attributes, "complete": True}),
                   ("entities.json", {"input": meta, **entities, "complete": True})):
    with open(os.path.join(out, name), "w", encoding="utf-8") as f:
        json.dump(body, f, indent=1, sort_keys=True); f.write("\n")
print(f"{len(actions)} actions, {sum(len(v) for v in attributes.values())} enum cases, input sha256 {meta['sha256'][:16]}")
