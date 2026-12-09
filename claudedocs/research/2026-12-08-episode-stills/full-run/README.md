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

## Run in small batches, then paused (2026-12-08, evening)

Launch (user go-ahead history.jsonl line 15043, "lets try small batches for the screenshot run"): `HEAVY_FLOOR_GB=7 HEAVY_MAX_SWAP_GB=8 heavy-preflight 34` exited 0 at about 41 GB available,
swap 6 GB. Reason for the lower budget (36 to 34), from the coordinator's measurement: 30.6 GB of the 32.1 GB inactive memory is file cache that can be evicted at once, and the model is 32 GB resident.
The guard files were not edited. The first job reported a 34.09 GB peak. Safety stops in force: available memory under 4 GB, swapouts above 50,000 pages in 60 s, REFUSED in the model log
(watch.sh writes `queue/STOP`; `model_server.py` and `drive.py` honour it). None tripped: lowest available memory seen 11 GB, swapouts 0 in every 60 s window after the first load (a one-off rise of 26.7k pages at load).

**Pause point.** The user asked to pause so the stm session can use the GPU; the coordinator wrote `queue/STOP`, the server exited cleanly after 1,171 jobs (peak 34.94 GB).
52 of 59 show-seasons have a selection and rendered stills: 1,089 jpgs in `/Volumes/Media/KidsMedia/stills-full/` (39 MB, so not committed; hashes in `results/stills-sha256.txt`),
1,039 keyed in `stills.json` plus 50 Wile E. Coyote in `stills-unkeyed.json`. Missing: Simpsons S13 and TNG S2-S7 (173 episodes). 1,268 captures exist (0 errors, 0 unparsed) of 1,353 queued jobs;
the TNG S2-S7 set-level jobs are built only after their listwise captures finish. `stills.json` is therefore partial.

**Resume** (only after the coordinator says stm is done; `$PY` = `/Volumes/Models/venvs/qwen4-mlxvlm/bin/python`, scratch = `/Volumes/Local Files/kidsmedia-stills-scratch`):

```sh
cd "/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-08-episode-stills/full-run"
rm queue/STOP
HEAVY_FLOOR_GB=7 HEAVY_MAX_SWAP_GB=8 ~/.claude/bin/heavy-preflight 34      # proceed only on exit 0
nohup nice -n 15 $PY -I model_server.py > "$SCRATCH/model.log" 2>&1 &       # one server only
nohup "$SCRATCH/watch.sh" > /dev/null 2>&1 &
nohup nice -n 15 $PY -I run_groups.py > "$SCRATCH/groups.log" 2>&1 &         # equals: drive.py --only s-the-simpsons:13 s-star-trek-the-next-generation:2 ... :7, grouped
$PY -I assemble.py --code-commit <sha of the commit holding these scripts>
```

## Measured numbers so far

| | calls | mean s per call | model s per episode | peak GB | guard swaps | notes |
|---|---|---|---|---|---|---|
| batch 1: TNG S1 (25 files) | 25 listwise, 3 set | 2.96 list, 7.33 set | 4.0 | 34.93 (first job 34.09) | 0 | hist 0.222 vs 0.325 baseline |
| batch 2: Bluey S1-3, Batman S1-4 (257) | 257 listwise, 29 set | 3.39 list, 10.2 set | 4.54 | 34.94 | Bluey 14, 21, 13 (10, 10, 13 pairs left above the guard); Batman 0, 1, 0, 0 | Bluey hist 0.262 vs 0.336; Batman 0.186 vs 0.226 |
| all 52 units (1,089 episodes) | 1,129 listwise, 139 set | 3.17 list, 8.46 set | 4.21 | 34.94 | 105 swaps, 33 pairs left above the guard | pair-weighted hist 0.191 vs 0.246 baseline (lower is better) |

Group wall times (run_groups, 4 extraction workers already done): 412, 637, 602, 684, 688 s for groups of 145-158 episodes (1.9-4.7 s of model time per episode).
Stills: 14.2 / 37.8 / 40.0 KB min / median / max, none over 60 KB, all 640x360.

Against the 20 pilot stills (which keep their ids and bytes): the model-plus-guard pick equals the pilot frame (within 3 s) for 0 of 10 Batman and 1 of 10 Bluey episodes. Mean pairwise histogram
similarity of those 10 episodes: Batman pilot 0.181 vs this run 0.173 (about equal); Bluey pilot 0.293 vs this run 0.360 (the pilot's 10-episode set is more distinct than this run's picks for the same episodes,
because this run chooses across a 51-episode season). By eye on side-by-side sheets: Bluey picks are comparable or better; Batman has fewer strong title cues than the pilot (E01 bat, E05 rose, E11 coins) and more face close-ups.
Notes: the model's written reasons for TNG name characters wrongly in places (Lwaxana Troi in four episodes), though the frames chosen are good (Naked Now frozen face, Skin of Evil, Where No One nebula).

## Run complete (2026-12-08, night)

stm released the GPU; the resume used the same terms (`HEAVY_FLOOR_GB=7 HEAVY_MAX_SWAP_GB=8 heavy-preflight 34`, rc=0 at about 41 GB after three 45 s waits). 154 more jobs ran (peak 34.93 GB, lowest available memory 11 GB,
no safety stop). `assemble.py --code-commit e085f368...` then wrote the final outputs: **1,262 stills** in `/Volumes/Media/KidsMedia/stills-full/` (45 MB, 640x360, 14.2 / 37.2 / 40.0 KB min / median / max, 0 over 60 KB):
**1,212 in `stills.json`** (every item maps to a library episode key, every sha256 matches its file, 0 duplicate ids) and **50 in `stills-unkeyed.json`** (Wile E. Coyote, keyed from the file name).
No still: Batman S1E10 (3.6 s stub), 7 Rebels specials and 3 Pete & Pete files with no season or episode number.

Whole-library numbers (59 show-seasons): 1,262 listwise calls (3.23 s mean) and 160 set-level calls (8.90 s mean), 4.36 s of model time per episode, 0 errors or unparsed answers, peak 34.94 GB.
Guard: see `results/tables.md` for swaps per season. Pair-weighted mean colour-histogram similarity of the picks 0.197 against 0.256 for the 35%-of-runtime frames (lower is better); by show the picks are lower in all 13.
In 7 show-seasons (Rebels S4, Clone Wars S3-S5, DOUG S1-S2, Pete & Pete S1) the picks score above the baseline on this measure (it counts colour only, not what is in the frame); the listwise and set-level model judgement, not this number, chose the frames.
