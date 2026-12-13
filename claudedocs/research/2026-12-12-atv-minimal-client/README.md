# A small Companion client for the Apple TV launch (issue #111)

Question from the owner, 2026-12-12: "could we just rewrite what we need from pyatv instead of using the entire library?"

Answer: yes. `tools/companion_min.py` does what a play does today (pair-verify with the stored credentials, read the sleep state, list
the apps, wake, launch the Infuse link) and imports the standard library and `cryptography`. On the Pi Zero W its import costs
0.65 s where pyatv's costs 11.15 s. The bridge runs it first and falls back to pyatv on any failure before the launch frame.
`docs/apple-tv.md` ("The small Companion client") has the rules, the numbers and the commands.

## What is in this folder

| file | what it is |
| --- | --- |
| `plan.md` | the plan written before the first edit: what a play needs, the pyatv file for each step, the decisions |
| `gen_fixtures.py` | the generator of `tools/fixtures/companion_min.json`; run in a venv with pyatv 0.18.0; seeded keys, no clock, no network |
| `probe_runs.py` | runs the read-only `probe` of the bridge N times on the Pi and prints numbers |
| `probe_pyatv_state.py` | the same read-only steps with pyatv (the A/B); no wake, no launch |
| `measure_overheads.py` | what a play costs besides its steps (start, compile, `import asyncio`, the module import), no device, no network |
| `raw/pi-probe-1-short-introduction.jsonl` | connection 1 of 3: the first version, the Projector asleep |
| `raw/pi-probe-2-pyatv-same-state.jsonl` | connection 2 of 3: pyatv, the same Apple TV in the same state |
| `raw/pi-probe-3-final.jsonl` | connection 3 of 3: the final version |
| `raw/pi-overheads-no-device.jsonl` | the overheads, 3 runs each |

## Results (Pi Zero W, quiet box, the Projector asleep, 2026-12-12 20:37 to 20:41, seconds)

| | import | find | connect | of which sleep state | app list | up to the launch | whole process | peak resident |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| small client, first version (connection 1) | 0.44 | not timed | 3.25 | 2.50 | 0.07 | 3.76 | 6.27 | 24.3 MB |
| pyatv, same state (connection 2) | 11.15 | 0.21 | 0.44 | included | 0.03 | 11.9 | not run | 50.3 MB |
| **small client, final (connection 3)** | **0.65** | **0.04** | **0.25** | **0.01** | **0.02** | **0.96** | **3.18** | **24.9 MB** |

- Connect of the final version, step by step: TCP 0.012, pair-verify 0.143, `_systemInfo` 0.041, `_touchStart` 0.014, `_sessionStart`
  0.008, `TVRCSessionStart` 0.015, `_tiStart` 0.006.
- The first version sent a shorter introduction and the sleeping Projector took 2.5 s to answer `FetchAttentionState`. pyatv's whole
  sequence fixed it, so the client now sends that sequence (the frames are compared byte for byte with pyatv's).
- Whole process = Python start 0.3 + compile of `atv_bridge.py` 0.35 + `import asyncio` 1.2 + the phases 0.96 + the rest. These
  overheads are paid by the pyatv path too (about 14 s for a pyatv play, by adding the measured parts; not measured as one run).
- The `import` phase of the small client excludes `import asyncio` (the bridge imports it first). Imported together, asyncio,
  `cryptography` and the module take 1.56 to 1.62 s with a `.pyc` and 1.77 to 1.85 s without (`raw/pi-overheads-no-device.jsonl`).
  The Pi runs the tools as root-owned files, so there is no `.pyc` for them (the checked-in `__pycache__` is the Mac's, `cpython-315`).
- **Not measured:** the wake and the launch. Nothing woke or launched a real Apple TV. One run of the final version, not three:
  the limit was 3 connections to a real Apple TV in total, and they went to the first version, the pyatv A/B and the final version.

## Tests

- `python3 -I tools/test_companion_min.py`: 44 tests with `cryptography` (29 skip with a message without it).
- `python3 -I tools/test_atv_bridge.py`: 111 tests (78 before; 33 new, 9 of them end to end against the fake Apple TV, which need `cryptography`).
- `<venv with pyatv 0.18.0>/bin/python -I tools/test_companion_min_live.py`: 6 tests, against pyatv itself.
- All three also ran on the Pi (Python 3.13.5, `cryptography` 51.0.1) and on Python 3.15.2 with `cryptography` 51.0.1.

## Not proven, and the next step

- A real wake and a real launch by the small client. Next step: the coordinator runs the real launch once with the owner present
  ("Run the first real launch" in `docs/apple-tv.md`), the Projector first, then the Bedroom (#110).
- A synchronous client would not need `import asyncio` (1.2 s of the 3.2 s). The brief asked for asyncio streams, so this is a
  measured option, not a change made.
- Compiling `companion_min.py` and `atv_bridge.py` once at deploy (a `.pyc` for Python 3.13 that the service user can read) would save
  about 0.2 s of the import; `deploy.sh` does not do it.
