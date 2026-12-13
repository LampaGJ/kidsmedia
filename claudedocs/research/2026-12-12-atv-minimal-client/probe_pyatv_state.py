#!/usr/bin/env python3
"""The same read-only probe on pyatv, for the same Apple TV in the same sleep state (issue #111, the A/B of the sleep-state read).

    sudo -n -u kidsmediastate nice -n 19 /opt/kidsmedia-atv/venv/bin/python -I probe_pyatv_state.py <bridge dir> <id> <address>

@pocTriage: research harness, run on the Pi in /srv/state/atv-min-spike as the service user. One connection: scan of the one address, connect
(which includes pyatv's own read of the power state), read the power state, list the apps, close. It calls pyatv's read-only functions
only: no turn_on, no launch_app. It prints numbers and words, never an id, address or credential.
"""
import asyncio
import json
import resource
import sys
import time

sys.path.insert(0, sys.argv[1])
import atv_bridge as B  # noqa: E402


async def main():
    device_id, address = sys.argv[2], sys.argv[3]
    marks = {}
    clock = time.monotonic
    t0 = clock()
    pyatv, exc, Protocol, PowerState, FileStorage = B._load_pyatv()
    marks["import"] = clock() - t0
    loop = asyncio.get_running_loop()
    storage = FileStorage(B.DEFAULT_STORAGE, loop)
    await storage.load()
    t = clock()
    confs = await pyatv.scan(loop, timeout=B.FIND_SECONDS, identifier=device_id, hosts=[address], storage=storage)
    conf = next(c for c in confs if device_id in c.all_identifiers)
    marks["find"] = clock() - t
    t = clock()
    atv = await pyatv.connect(conf, loop, storage=storage)
    marks["connect"] = clock() - t
    state = atv.power.power_state.name
    t = clock()
    apps = await atv.apps.app_list()
    marks["apps"] = clock() - t
    pending = atv.close()
    if pending:
        await asyncio.wait(pending, timeout=2)
    return {"phases": {k: round(v, 3) for k, v in marks.items()}, "state": state, "apps": len(apps),
            "infuse": any(a.identifier == B.INFUSE_BUNDLE_ID for a in apps), "total_s": round(clock() - t0, 3),
            "peak_rss_kb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}


print(json.dumps(asyncio.run(main()), separators=(",", ":")), flush=True)
sys.stdout.flush()
import os  # noqa: E402
os._exit(0)
