import sys, time, json
sys.path.insert(0, "/srv/state/atv-slim-spike")
import atv_bridge as B
runs = int(sys.argv[1]); secs = float(sys.argv[2])
for r in range(runs):
    L = B.Listener()
    t0 = time.monotonic()
    snaps = []
    orig = L.feed
    def feed(src, data, orig=orig, snaps=snaps, t0=t0, L=L):
        ok = orig(src, data)
        if ok:
            snaps.append((round(time.monotonic() - t0, 2), json.dumps(B.lean_devices(L, "/nonexistent")["devices"], sort_keys=True)))
        return ok
    L.feed = feed
    B.listen(secs, L)
    final = json.dumps(B.lean_devices(L, "/nonexistent")["devices"], sort_keys=True)
    first_final = next((t for t, s in snaps if s == final), None)
    counts = {}
    for t, s in snaps:
        counts.setdefault(len(json.loads(s)), t)
    print("run", r, "final=%d TVs" % len(json.loads(final)), "answer complete at", first_final, "s; TV count first reached at", counts, flush=True)
