# Where the time of an Apple TV play goes (issue #108)

Measured 2026-12-12 on the box (a Pi Zero W, one 1 GHz ARMv6 core, 437 MB), against the Projector Apple TV. Question from the owner,
after his first real play: "i was able to send it to projector but it took a while".

## What was measured, and what was not

Nothing here woke or launched an Apple TV. The probe (`probe.py`) calls the bridge's own play code with `args.stop_after` set, so it
ends after the find or after the app list and closes the connection. The wake and the launch were **not measured on a real device**.

Hard limits kept: the Projector only (id and address fixed in the script); 3 probe connections in total, 3 spent (the counter file
in the scratch folder ended at 3; `stop=apps` is the only mode that connects); the credentials are read inside the bridge process
by pyatv and the probe prints numbers and a result code only. The owner played to another Apple TV from the box during the session
(the journal shows plays at 19:47 and 19:54); the probe waits while a real play runs, and one run waited 10 s for that.

The brief asked for three runs before and three after, and also for at most 3 connections. The limit won. The three connections went
to three full BEFORE runs (import, find, connect, app list), as the coordinator's change of plan asked. Eight further runs made no
connection: three find-only runs (before), two warm find-only runs (the "after" of the import), and the import-only probes.

## Results

### Before: the ordinary play, phase by phase (`probe.py --mode cold`, `raw/probe-results.jsonl`)

| run | connection | import | find (lookup + scan) | connect | app list | total, start to end | note |
| --- | --- | --- | --- | --- | --- | --- | --- |
| before-find-1 | none | 15.83 | 0.15 (0.03 + 0.12) | - | - | 16.07 | stop after find, waited 10 s for a real play |
| before-find-2 | none | 20.1 | 0.30 (0.16 + 0.14) | - | - | 20.47 | stop after find |
| before-find-3 | none | 18.28 | 0.20 (0.10 + 0.10) | - | - | 18.61 | stop after find |
| before-full-1 | 1 | 9.59 | 0.10 (0.04 + 0.06) | 0.25 | 0.02 | 10.05 | stop after apps |
| before-full-2 | 2 | 9.75 | 0.12 (0.06 + 0.06) | 0.3 | 0.05 | 10.28 | stop after apps |
| before-full-3 | 3 | 9.52 | 0.10 (0.04 + 0.06) | 0.24 | 0.02 | 9.96 | stop after apps |

All times are seconds. "find" is the unicast lookup in the standard library plus pyatv's scan of one address.

1. **The import is almost the whole cost before the wake**: 9.5 to 9.75 s of 10.0 to 10.3 s on a quiet box. Connect and app list
   together take 0.3 s. The find takes 0.1 s, not the 4 s of `FIND_SECONDS` (that constant is only the ceiling of pyatv's scan;
   the scan returns when the host has answered).
2. The three find-only runs were made a few minutes after the owner's plays and show the import at 15.8, 20.1 and 18.3 s. The three
   full runs, five minutes later, show 9.5 to 9.75 s, and the import-only probe 10.9 s. The cause of the slow ones was not
   established (competing work from the owner's plays is the likely one). The honest range of the import is 9.5 to 20 s.
3. Wake (up to `WAKE_SECONDS` = 12 s when the Apple TV sleeps) and the launch (one retry after 3 s) add to this; both unmeasured.
   The 28 s in the journal (19:40:41 to 19:41:09) fits an import of 10 to 20 s plus a wake.

### After: the warm launcher, no connection (`probe.py --mode warm --stop find`)

| warm run | ready after | request to end of find | find (lookup + scan) | resident when ready (kB) | proportional (kB) |
| --- | --- | --- | --- | --- | --- |
| warm-find-1 | 10.49 s | 0.19 s | 0.14 (0.04 + 0.10) | 46256 | 38209 |
| warm-find-2 | 9.37 s | 0.42 s | 0.28 (0.08 + 0.20) | 46256 | 38209 |

With the library imported ahead, the request reaches the end of the find 0.2 to 0.4 s after it arrives; connect and app list add
about 0.3 s. The saving per play is the import: 9.5 to 9.75 s on a quiet box, more when the import is slow. The probe calls the same
functions the warm child calls (`do_play(args, timer, preloaded)`); it does not send the request through the child's stdin.
That pipe is tested with stubs and, for the process rules, on the Pi (below).

### A small Companion client: what its imports cost (`probe_crypto.py`, imports only, no device)

A rewrite would need only X25519, Ed25519, ChaCha20-Poly1305 and HKDF from `cryptography`.

| import, fresh interpreter, 3 runs | seconds (min to max, median) | resident (kB) | modules |
| --- | --- | --- | --- |
| baseline | 0.00 to 0.00, median 0.00 | 7324 | 35 |
| x25519 | 0.39 to 0.44, median 0.39 | 15128 | 67 |
| ed25519 | 0.40 to 0.44, median 0.44 | 15072 | 66 |
| chacha20poly1305 | 0.43 to 0.48, median 0.45 | 15108 | 74 |
| hkdf | 0.38 to 0.43, median 0.42 | 14976 | 65 |
| all_four | 0.48 to 0.51, median 0.51 | 15324 | 81 |
| pyatv_companion_lean | 10.87 to 10.94, median 10.92 | 46040 | 675 |

All four together cost 0.5 s and 8 MB over the bare interpreter, against 10.9 s and 39 MB for the Companion-only pyatv import.
The remaining pieces of a small client (the OPACK and TLV8 encodings, the frame layer) are pure Python and are not in this
measurement. If the client is written, the floor of a play is about 0.5 s of import, 0.1 s of find, 0.3 s of connect and app
list, and then the wake and the launch.

### Memory, service plus one warm launcher (`memory_probe.sh`)

A second copy of the real service (new code, port 18081, its own state folder; the live service on 8081 was not touched) was asked
for the list, so it started its real warm launcher through the real `AtvWarm` class. `raw/memory-run2.txt` has every line.

| | resident (kB) | proportional share (kB) |
| --- | --- | --- |
| the service, idle | 20120 | 12546 |
| the service, with the launcher ready | 20184 | 11779 |
| the warm launcher, ready | 47244 | 38489 |
| together | 67428 | 50268 |

About 67 MB resident (50 MB proportional) of 437 MB in the box; the system's "available" memory fell from 305 to 282 MB when the
launcher was ready. That is under the unit's 160M limit, **but that limit is not enforced here**: `/proc/cmdline` has
`cgroup_disable=memory`, so `MemoryMax=160M` does nothing and `MemoryCurrent` reads "[not set]" (there is no
`/sys/fs/cgroup/system.slice/kidsmedia-state.service/memory.current`). The numbers are from `/proc/<pid>/status` and `smaps_rollup`.

Rules checked with real processes (the script sends no play and the launcher connects to nothing):

| rule | result |
| --- | --- |
| a list request starts one launcher; later list requests keep the same one (pid 22339 before and after a request 20 s later) | holds |
| the service stops (SIGTERM): the launcher is gone within 3 s | holds |
| the service is killed (SIGKILL): the launcher sees the end of its input and is gone within 3 s | holds |
| no list request for 45 s: the launcher leaves by itself, 45 s after it was ready, and the service logs "left unused" | holds |
| time from the list request to "launcher ready" | 15.4 s, 16 s (round 2, polled), 14.3 s: the scan runs beside the import, and the box does about 5 s more work than the 9.4 to 10.5 s of the import alone |

So a tap in the first 14 to 16 s after the popup opens finds the launcher still importing and takes the ordinary path (the launcher
is ended so that the ordinary path has the core to itself). A tap after that skips the import.

## Decision on skipping the unicast lookup

Not built. The plan was to build the pyatv config from the lookup record and skip the 4 s find, if the saving measured 3 s or more.
The find takes 0.10 to 0.30 s in eight runs (lookup 0.03 to 0.16 s, pyatv scan 0.06 to 0.20 s), so the saving is at most 0.2 s.

## Files

- `probe.py`: the phase probe (cold, warm, find-only or up to the app list); `probe_crypto.py`: the import costs;
  `memory_probe.sh`: the second service copy, memory and the launcher's lifetime rules; `summarize.py`: makes the tables above.
- `raw/probe-results.jsonl`: every probe row, as the probe wrote it on the Pi. `raw/crypto-imports-and-warm-find.txt`: the console
  output of the import and warm runs. `raw/memory-run1-first-request-lost.txt`: a first run of the memory script in which the first
  list request came before the service listened, so no launcher started (kept; the fixed script is the second run).
- `raw/memory-run2.txt`: the second run of the memory script (every number in the memory section above).
- Scratch on the Pi, `/srv/state/atv-play-spike`, was removed at the end.
