import sys, json, asyncio, time
sys.path.insert(0, "/srv/state/atv-slim-spike")
import atv_bridge as B
D = "/srv/state/atv-slim-spike"
def prog(stage):
    with open(D + "/xcheck.progress.jsonl", "a") as f:
        f.write(json.dumps({"job": "atv-slim-xcheck", "stage": stage, "at": time.strftime("%FT%TZ", time.gmtime())}) + "\n")
prog("start")
# what the three Apple TVs advertise (public advertisement ids, no pairing material)
L = B.Listener(); B.listen(3, L)
tvs = {d["name"]: d for d in B.discover(L) if B.is_apple_tv_model(d["model"])}
rt = {}
for services, _ds, _m in L.responses():
    for s in services:
        if s.type == "_companion-link._tcp.local" and s.properties.get("rpmrtid"):
            rt[str(s.address)] = s.properties["rpmrtid"]
by_name = {n: (d["id"], rt.get(d["address"])) for n, d in tvs.items()}
print("found", sorted(by_name), flush=True)
FAKE = "FAKE-CHECK-CREDENTIALS-NOT-REAL"
variants = {
 "mix": [
   {"protocols": {"airplay": {"identifier": by_name["Basement Apple TV"][0]}, "companion": {"credentials": FAKE}}},
   {"protocols": {"companion": {"identifier": by_name["Projector Apple TV"][1], "credentials": FAKE}}},
   {"protocols": {"companion": {"identifier": by_name["Bedroom Apple TV"][1], "credentials": ""}}},
 ],
 "none": [],
}
for vname, entries in variants.items():
    path = "%s/fake-%s.conf" % (D, vname)
    with open(path, "w") as f:
        json.dump({"version": 1, "devices": entries}, f)
    t = time.monotonic(); lean = B.lean_scan(path); tl = time.monotonic() - t
    prog("pyatv-scan-start-" + vname)
    t = time.monotonic(); full = asyncio.run(B.do_scan(path)); tf = time.monotonic() - t
    prog("pyatv-scan-done-" + vname)
    print(vname, "lean %.1fs" % tl, "pyatv %.1fs" % tf, "EQUAL" if lean == full else "DIFFERENT", flush=True)
    print(" lean ", json.dumps([(d["name"], d["id"], d["model"], d["address"], d["ready"]) for d in lean["devices"]]), flush=True)
    if lean != full:
        print(" pyatv", json.dumps([(d["name"], d["id"], d["model"], d["address"], d["ready"]) for d in full["devices"]]), flush=True)
prog("complete")
