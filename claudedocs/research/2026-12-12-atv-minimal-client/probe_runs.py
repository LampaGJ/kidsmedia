#!/usr/bin/env python3
"""Run the read-only `probe` of tools/atv_bridge.py N times and print one JSON line per run (issue #111).

    sudo -n -u kidsmediastate nice -n 19 /opt/kidsmedia-atv/venv/bin/python -I probe_runs.py <bridge dir> <id> <address> <runs>

@pocTriage: research harness; it runs on the Pi, in a scratch copy of the code (/srv/state/atv-min-spike), as the service user, so the
pairing file is read inside the bridge process and nothing here ever sees a credential. Each run is one connection to the Apple TV that
connects, pair-verifies, reads the sleep state, lists the apps and closes. The probe has no code path to a wake or a launch. The line
it prints holds numbers and words only: the wall seconds of the whole process, the phase line, and the probe's own answer without
any id or address.
"""
import json
import subprocess
import sys
import time

from_dir, device_id, address, runs = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
for run in range(runs):
    start = time.monotonic()
    out = subprocess.run([sys.executable, "-I", from_dir + "/atv_bridge.py", "probe", "--id", device_id, "--address", address],
                         capture_output=True, text=True, timeout=60)
    wall = time.monotonic() - start
    try:
        answer = json.loads(out.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError):
        answer = {"unreadable": True}
    phases = None
    for line in out.stderr.splitlines():
        if line.startswith('{"phases"'):
            phases = json.loads(line)["phases"]
    print(json.dumps({"run": run + 1, "exit": out.returncode, "wall_s": round(wall, 3), "phases": phases, "answer": answer,
                      "stderr_lines": len(out.stderr.splitlines())}, separators=(",", ":")), flush=True)
    if run + 1 < runs:
        time.sleep(3)
