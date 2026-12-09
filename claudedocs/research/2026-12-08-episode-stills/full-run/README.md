# Full-library episode stills (issue #25): status, measured numbers, how to resume

Status on 2026-12-08: stage 1 (CPU extraction) is finished for all 1,262 keyable episodes. The model stages (listwise, set-level), the guard and the render have not run,
because `heavy-preflight 36` exited 3 on all three waits (10 minutes apart): about 34-39 GB available against the 44 GB it needs (35 GB peak plus an 8 GB floor), and 6 GB of swap
against its 4 GB limit. No stills exist yet in `/Volumes/Media/KidsMedia/stills-full/`. Nothing was loaded on the GPU.

## What is in this folder

| file | role |
|---|---|
| `10_manifest.py`, `episodes.json` | the pinned input: 1,273 episodes from the build-site `library.json` (sha256 inside), ffprobe facts, status |
| `extract_lib.py` | stage 1, deterministic, no model: shot changes, 24 even samples, 16:9 crop at 448 px, rejects, farthest-point 12 |
| `jobs_lib.py` | builds the listwise job (12 frames, 448 px, schema, short reasons) and the set-level job (chunks of at most 10 episodes, 3 candidates each) |
| `model_server.py` | the only model step: loads Qwen4-35B-A3B once, polls `queue/`, writes one capture per job to `captures/`; refuses under 40 GB free memory |
| `select_lib.py` | deterministic consumer of the captures: guard across the whole season (so across chunk edges), render 640x360 tuned to 40 KB (60 KB hard) |
| `drive.py` | orchestrator: extraction in 4 workers, builds jobs as captures complete, runs select and render per show-season, writes `selection/<unit>.json` |
| `assemble.py` | writes `stills.json`, `stills-unkeyed.json`, the sha256 manifest, per-show replay records `{inputHash, codeCommit, outputHash}` and `results/tables.md` |
| `selftest.py` | exercises jobs, guard and render with synthetic captures (not model output) |
| `export_candidates.py`, `results/candidates-extracted.json` | the committed pin of stage 1 (kept frame times, timings per episode) |
| `state.json` | stage, round, baseSha, doneGroups |

## Measured so far (stage 1)

- Calibration unit: Star Trek TNG season 1 (25 files, 46 minutes each, the opener 91 minutes, 960x720). The pilot's scene filter decodes every frame:
  27 s for one 46-minute episode (333-frame pool), 4.3x the pilot's 6.2 s wall per episode. Per the rule, I changed the code, not the target: shot changes now come from
  the encoder's own keyframes (ffprobe packet flags, no decode), thinned to 40, plus the same 24 even samples. Same episode: 3.8 s, pool 63. Contact sheets of the two modes were
  read by eye: comparable frame variety.
- All 1,262 episodes (cheapest show first, 4 workers, `nice -n 15`): 4.5 s of worker time per episode (median 4.3, p95 7.6, max 8.7), 24.8 minutes wall including the calibration unit.
  12 candidates kept for every episode, 0 errors, no episode needed the relaxed rejects.
- Peak: extraction only, no model resident. Scratch: 374 MB on `/Volumes/Local Files/kidsmedia-stills-scratch` (349 GB free there; `/tmp` has 14 GB).
- Not measured: seconds per episode of the two model calls on live action (pilot: 3.1 s listwise, 1.1 s set-level, so about 90 minutes for the library), peak GPU memory (pilot 35.3 GB),
  and the benefit numbers. The guard and render were run with synthetic captures only. Their mechanics check out: guard swaps 0-2 per season, no remaining pair above the threshold,
  all 640x360, bytes 12.7-40.9 KB (limit 60 KB), pilot ids kept, chunks balanced (25 episodes become 9, 8, 8).

## Decisions taken in code

- Episode id is `<show id>-s<SS>e<EE>`, the same key as the 20 pilot stills. The pilot stills (Batman S1 E01-E09 and E11, Bluey S1 E02-E11) are copied unchanged and count as fixed members in the guard.
- Not keyed, so not in `stills.json` (build-site cannot map them today): 7 Rebels specials, 3 Pete & Pete files with no season. Batman S1E10 is a 3.6 s stub: no still.
- The 50 Wile E. Coyote files have no episode number in `library.json` (build-site does not parse "(Ep. N)"). They are processed with the number from the file name and listed in `stills-unkeyed.json`;
  merge them into `stills.json` once the parser maps them.
- The guard threshold is a colour-histogram intersection of 0.55: about the 95th percentile of pairwise similarity of 35%-runtime frames in TNG S1, Bluey S1 and Wile E. A swap needs a gain of at least 0.05.
- Double-length files (DOUG pairs, TNG and Prodigy openers) get one still, keyed by the first episode number.

## Resume (two commands, after `heavy-preflight 36` exits 0)

```sh
cd "/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-08-episode-stills/full-run"
PY=/Volumes/Models/venvs/qwen4-mlxvlm/bin/python
nohup nice -n 15 $PY -I model_server.py > "/Volumes/Local Files/kidsmedia-stills-scratch/model.log" 2>&1 &
# calibration unit first (queue names sort first), then the rest, then a final pass that writes queue/STOP
nohup nice -n 15 $PY -I drive.py --only s-star-trek-the-next-generation:1 --prio > "/Volumes/Local Files/kidsmedia-stills-scratch/drive-calib.log" 2>&1 &
nohup nice -n 15 $PY -I drive.py --exclude s-star-trek-the-next-generation:1 > "/Volumes/Local Files/kidsmedia-stills-scratch/drive-full.log" 2>&1 &
# when both drivers exit: assemble (use the commit that holds this code)
$PY -I assemble.py --code-commit <40-hex>
```

Everything is resumable: a stage is done when its artifact ends with `{"complete":true,...}`. Heartbeats: `reports/.progress/episode-stills-full-{driver,driver-calib,model}.json`.
Delete `/Volumes/Local Files/kidsmedia-stills-scratch` and `queue/` when the run is done.

## Resume attempt (2026-12-08, evening)

The user chose small batches (history.jsonl line 15043: "lets try small batches for the screenshot run"). The one-run override
`HEAVY_FLOOR_GB=7 HEAVY_MAX_SWAP_GB=8 heavy-preflight 36` needs 43 GB available. It was checked 33 times over 25 minutes: available 29-40 GB, swap 6 GB, rc=3 every time.
The model was not loaded and the guard files were not edited. Batch 1 (TNG S1) starts when that check exits 0.
