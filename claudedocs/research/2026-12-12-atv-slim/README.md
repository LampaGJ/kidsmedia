# Slim the Apple TV helper (issue #106): what was measured

Date: 2026-12-12. Box: Raspberry Pi Zero W (armv6l, one core, 426 MB, Python 3.13.5), venv `/opt/kidsmedia-atv/venv` (pyatv 0.18.0),
used read-only. The box was idle for every timed run (load average 0.3 at the start of each series; nothing streaming), and every
process ran as `nice -n 19`, like the service runs it. Python on the Mac cannot open LAN sockets, so every number was taken over ssh
on the box. Nothing was sent to any Apple TV: the launch is a stub, and the scan only listens and asks multicast DNS questions.

## Result in one table

Whole-process wall time and peak memory (the highest resident size of the process, from `resource.getrusage`, `tools-on-box/peak.py`).
"Before" is the bridge of commit ad93b48 (`old_atv_bridge.py` on the box). "After" is the bridge at commit 91b989b.
Cold means the page cache was dropped just before (`echo 3 > /proc/sys/vm/drop_caches`). Warm means the next run.

| | before | after |
| --- | --- | --- |
| scan, cold | 22.8 s, 47.8 MB | 3.7 s, 11.4 MB |
| scan, warm (two runs) | 19.7 s and 20.1 s, 48.1 MB | 4.2 s and 3.6 s, 11.3 MB and 11.4 MB |
| play up to the launch, cold | 17.1 s, 47.7 MB | 14.3 s, 45.4 MB |
| play up to the launch, warm (two runs) | 13.9 s and 15.0 s, 48.0 MB | 11.4 s and 11.4 s, 45.6 MB |

"Play up to the launch" times a real `play` run against a fake pairing file (fake credentials, written for the test) and a stub in
place of the connect, so the launch sends nothing. It includes finding the device, the import, and the process ending.

Where the play time goes (from the marks inside `raw/play-matrix.txt`, seconds from the start of the bridge):

| | before, cold | before, warm | after, cold | after, warm |
| --- | --- | --- | --- | --- |
| find the device | 0.5, after the import, inside pyatv | 0.4 and 0.4, after the import | 0.02 before the import, then 0.7 inside pyatv | 0.02, then 0.3 and 0.3 |
| import | 13.42 | 10.64, 11.77 | 11.71 (Companion only) | 9.41, 9.40 |
| launch reached | 13.96 | 11.02, 12.15 | 12.39 | 9.73, 9.73 |
| process ended (wall) | 17.1 | 13.9, 15.0 | 14.3 | 11.4, 11.4 |
| time from launch to process end | 3.1 | 2.9, 2.9 | 1.9 | 1.7, 1.7 |

What the play saving is made of: about 1 s of the import (the Companion-only import), and about 1.2 s that `os._exit` takes off the
process teardown. The scan saving (about 16 s) is the whole of rung 2.

## What each rung gave

### Rung 1: where the 14 s goes (nothing to fix cheaply)

- Every `.py` file in the venv's `pyatv` folder has its `.pyc`: 1096 of 1096 (`raw/pyc-coverage.txt`). Python reads them: 638 code
  objects came from `.pyc` files, 0 were written, 0 were stale (`raw/pyc-used.txt`). A missing or unwritable cache is not the cause.
- The cost is CPU, not disk. A cold page cache adds about 3 s (17.1 s against 13.7 s wall for `import pyatv`, both with
  `-X importtime` on; `raw/peak-cold-importtime.txt`, `raw/peak-warm-importtime.txt`); the warm number is the CPU floor.
- `python -X importtime` (`raw/importtime-warm.txt`) shows 767 modules and 12.5 s of self time. The biggest owners by self time:
  pyatv itself 2.4 s, aiohttp 2.3 s, pydantic 0.9 s plus pydantic_core 0.7 s, urllib3 0.55 s, cryptography 0.36 s, asyncio 0.35 s,
  protobuf (`google`) 0.34 s, attrs 0.34 s, zeroconf 0.31 s. No one package dominates, so no single dependency can be dropped.
- A bare interpreter starts in 0.3 s and 8.9 MB (`raw/peak-startup.txt`), so the cost is the imports, not Python.

### Rung 2: scan without importing pyatv (kept, big win)

- `tools/atv_bridge.py` asks the same multicast DNS questions pyatv asks (the nine service types, QU-bit PTR questions, a resend
  after one second, unicast follow-ups for sleeping devices), parses the answers with `struct` and `socket`, and applies the same id,
  name, model and Apple TV rules. It reads the pairing file's JSON itself for the `ready` flag.
- It listens at least 2.5 s and at most 4 s, and stops once the list has not changed for 1.5 s. On the real LAN all three Apple TVs
  have answered by 0.2 to 0.7 s (`raw/lean-scan-timeline.txt`, eight runs), so the 4 s is mostly the quiet wait.
- Same answer as the pyatv scan, on the real LAN, read-only, run twice (`raw/lean-scan-real-lan-1.json` and `-2.json`): the whole JSON
  equals `claudedocs/research/2026-12-12-apple-tv-handoff/raw/bridge-scan.json` (three Apple TVs, same ids, names, models,
  addresses, `ready`, `reason`, same order). The pairing path was a file that does not exist, so `ready` is false for all three, like
  the saved scan (the box still had no pairing file at that time).
- The `ready` flag was also compared with the real pyatv scan using a fake pairing file that holds credentials for one of the three
  (`raw/xcheck-ready-vs-pyatv.txt`): equal, with the lean scan at 2.5 s and pyatv at 16.7 s.
- Any problem (a pairing file in another format, bad JSON, a socket error) falls back to the pyatv scan. The pairing file is read
  before the listening starts, so that fallback is not delayed (commit 91b989b).

### Rung 3: play with only the Companion part of pyatv (kept, small win)

- The bridge finds the device with a unicast question to the address the service already sends (`--address`), then loads pyatv
  through a stand-in parent package and imports only `pyatv.interface`, `pyatv.core`, `pyatv.protocols.companion`, the facade, the
  file storage and `pyatv.conf`. The AirPlay, MRP, DMAP and RAOP protocol modules do not load (676 modules, against 815).
  Any failure before the connect falls back to the full import (tested with a stub that raises).
- The saving is small, because pydantic, aiohttp, protobuf and zeroconf still load through pyatv's own core. Interleaved on the box,
  five rounds each, import time measured inside the process (`raw/import-ab.txt`): full import 12.03 s median (11.86 to 13.6 s),
  Companion-only 10.91 s median (10.62 to 11.81 s). That is 1.1 s, about 9 percent. In the play matrix the saving read 1.2 to 2.4 s.
- Peak memory falls by about 2 MB only (45.6 MB against 48.0 MB).
- `os._exit` after the output is flushed (commit deef5bb) removes about 1.2 s of teardown (3.0 s to 1.8 s between the launch and the
  end of the process), and is not specific to the lean import.

### Rung 4: a persistent process (not built; the owner's call)

After rungs 1 to 3 a play still spends 9 to 12 s on the import before it reaches the Apple TV. Only a process that stays loaded
(about 50 MB held all the time, a play of about 5 s, per `docs/apple-tv.md`) removes that. The scan no longer needs it.

## What only a real Apple TV can show

- Whether the Companion-only import connects and launches on a real device. The launch path was tested against a stub, and the lean
  loader against a fake responder on the box's loopback (`PYATV_UDNS_PORT`), because the box has no pairing file. A failure before
  the connect falls back to the full import; a failure after the connect does not. The owner's first real play settles it.
- The real find time, wake time (up to 12 s) and connect time of a play. These are unchanged by this work, and are not in the table.
- That the Bedroom Apple TV reads `ready: true` once the box holds its credentials (the pairing was in progress during this work,
  and no pairing file was read).

## Method notes and caveats

- Order of the final runs: scan matrix (before and after, cold then two warm each), play matrix (same), then the import
  matrix and the interleaved import A/B. Scripts are in this folder (`scan-matrix.sh`, `play-matrix.sh`, `measure-play.py`,
  `import-matrix.sh`, `import-ab.sh`, `rung3-probe.py`, `measure-rung1.sh`); `tools-on-box/` holds the helpers that ran on the box.
- A first play matrix ran while the coordinator was pairing the Bedroom Apple TV on the same box, so it read slow. It was
  discarded and the whole matrix re-run on a quiet box (load 0.3 at start).
- Run-to-run spread on this one-core box is about 1 s on an import. Use the medians in `raw/import-ab.txt` for the import saving.
- Not measured: a scan or play through the running service (the live service was not touched); only bare processes were timed. The
  earlier handoff measured the service adding about 5 s to a scan.
- Over the budget in one way: the brief allowed 10 reads and probes before the first edit, and rung 1 and the lean-scan trials took
  more. The extra probes were all read-only.
- The web limits (`ATV_SCAN_MAX_MS` 45000, `ATV_PLAY_TIMEOUT_MS` 50000) and the service limits (`ATV_SCAN_TIMEOUT_S` 40,
  `ATV_PLAY_TIMEOUT_S` 45) were not lowered. They have to cover the fallbacks (the pyatv scan at 20 to 26 s, and a play with the full
  import at 14 to 17 s of import plus wake and connect), which cost what they always did. The web proof
  (`claudedocs/research/2026-12-12-apple-tv-handoff-ui/proof.mjs`) was not re-run, because nothing in the page changed.

## Files

`raw/` holds every measured output (`scan-matrix.txt`, `play-matrix.txt`, `import-matrix.txt`, `import-ab.txt`, `importtime-*.txt`,
`peak-*.txt`, `pyc-*.txt`, `lean-scan-*.txt`, `lean-scan-real-lan-*.json`, `xcheck-ready-vs-pyatv.txt`, `rung3-lean.txt`, the progress
logs, and `run-final.out`).
