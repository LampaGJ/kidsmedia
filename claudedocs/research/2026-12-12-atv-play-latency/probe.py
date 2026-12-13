#!/usr/bin/env python3
"""Research probe for issue #108: time the phases of an Apple TV play on the Pi, with no wake and no launch.

Runs on the Pi, under the atv venv, as the service's user (the pairing file is mode 600), from a scratch folder that also holds a
copy of tools/atv_bridge.py. It calls the bridge's own play code with args.stop_after set, so it ends after the find or after the
app list and closes the connection: the wake and the launch never run. It reads the pairing file only through pyatv inside this
process and prints numbers only (phases, a result code). Hard limits, from the owner's brief of 2026-12-12:
  - the Projector only (PROJECTOR below), nothing else;
  - at most 3 probe connections in total (stop=apps connects; a counter file in this folder holds the count, raised BEFORE the run);
  - stop=find makes no connection (a unicast mDNS question and the pyatv lookup of one address).
It waits while a real play is running on the box, so the owner's play and these timings do not disturb each other.

  probe.py --mode cold --stop find|apps --address IP [--no-record]
  probe.py --mode warm --stop find|apps --address IP [--choose SECONDS]     (the import happens first, as the warm launcher does it)
  probe.py --mode record-check --address IP                                  (no connection: builds the config from the lookup record)
"""
import argparse
import asyncio
import json
import os
import resource
import subprocess
import sys
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script folder from sys.path; add it back on purpose
import atv_bridge as B  # noqa: E402

PROJECTOR = "7E:B5:15:82:42:13"
CONNECTION_LIMIT = 3
COUNTER = os.path.join(HERE, "connections.count")
RESULTS = os.path.join(HERE, "results.jsonl")


def vm_rss_kb() -> int:
    with open("/proc/self/status", encoding="ascii") as fh:
        for line in fh:
            if line.startswith("VmRSS:"):
                return int(line.split()[1])
    return -1


def mem_kb() -> dict:
    """This process's memory now: resident (VmRSS), peak resident (VmHWM) and the proportional share (Pss, from smaps_rollup)."""
    out = {}
    for path, keys in (("/proc/self/status", ("VmRSS", "VmHWM")), ("/proc/self/smaps_rollup", ("Pss",))):
        try:
            with open(path, encoding="ascii") as fh:
                for line in fh:
                    k = line.split(":")[0]
                    if k in keys:
                        out[k] = int(line.split()[1])
        except OSError:
            pass
    return out


def real_play_running() -> bool:
    out = subprocess.run(["pgrep", "-f", "atv_bridge.py play"], capture_output=True, text=True).stdout.split()
    return bool(out)


def spend_connection() -> int:
    used = 0
    if os.path.exists(COUNTER):
        with open(COUNTER, encoding="ascii") as fh:
            used = int(fh.read().strip() or "0")
    if used >= CONNECTION_LIMIT:
        sys.exit("probe: the limit of %d probe connections is spent" % CONNECTION_LIMIT)
    with open(COUNTER, "w", encoding="ascii") as fh:
        fh.write(str(used + 1))
    return used + 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=("cold", "warm", "record-check"), required=True)
    ap.add_argument("--stop", choices=("find", "apps"), default="find")
    ap.add_argument("--address", required=True)
    ap.add_argument("--storage", default="/srv/state/pyatv.conf")
    ap.add_argument("--no-record", action="store_true", help="force the old pyatv lookup (the 4 s FIND_SECONDS wait)")
    ap.add_argument("--choose", type=float, default=0.0, help="warm mode: seconds between ready and the request")
    ap.add_argument("--label", default="")
    a = ap.parse_args()
    waited = 0
    while real_play_running() and waited < 120:
        time.sleep(2)
        waited += 2
    if real_play_running():
        sys.exit("probe: a real play kept running for 120 s; no probe was made")
    args = types.SimpleNamespace(id=PROJECTOR, address=a.address, url="http://192.168.68.54/media/probe.mp4", position=0.0,
                                 storage=a.storage, stop_after=a.stop, no_record=a.no_record)
    assert args.id == PROJECTOR and args.stop_after in ("find", "apps")
    connection = spend_connection() if a.stop == "apps" and a.mode != "record-check" else 0
    timer = B.PhaseTimer()
    row = {"mode": a.mode, "stop": a.stop, "no_record": a.no_record, "label": a.label, "connection_no": connection,
           "waited_for_real_play_s": waited}
    t0 = time.monotonic()
    try:
        if a.mode == "warm":
            loaded = B._load_pyatv_lean()
            row["ready_s"] = round(time.monotonic() - t0, 2)
            row["rss_kb_when_ready"] = vm_rss_kb()
            row["mem_kb_when_ready"] = mem_kb()
            time.sleep(a.choose)
            t0 = time.monotonic()
            doc = asyncio.run(B.do_play(args, timer, preloaded=loaded))
            row["request_s"] = round(time.monotonic() - t0, 2)
        else:
            doc = asyncio.run(B.do_play(args, timer))
            row["total_s"] = round(time.monotonic() - t0, 2)
        row["result"] = doc.get("stopped_after") or doc.get("error")
    except B.Refusal as r:
        row["result"] = "refused:" + r.code
        row["total_s"] = round(time.monotonic() - t0, 2)
    except Exception as e:  # noqa: BLE001 - class name only: a message could hold a secret
        row["result"] = "error:" + type(e).__name__
        row["total_s"] = round(time.monotonic() - t0, 2)
    row["phases"] = {k: round(v, 2) for k, v in timer.seconds.items()}
    row["detail"] = {k: round(v, 2) for k, v in timer.detail.items()}
    row["warm"] = timer.warm
    row["max_rss_kb"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    row["mem_kb_at_end"] = mem_kb()
    line = json.dumps(row, sort_keys=True)
    with open(RESULTS, "a", encoding="utf-8") as fh:
        fh.write(line + "\n")
    print(line)
    return 0 if str(row["result"]).startswith(("find", "apps")) else 1


if __name__ == "__main__":
    code = main()
    sys.stdout.flush()
    os._exit(code)
