# Create iCloud Link: reliability and quiet (2026-12-12)

Basis for the Always Allow step: the owner's words of 2026-12-12 were "address the create icloud link issue until resolved. take another swag at getting attrs to work." The coordinator read them as delegating the choice and takes responsibility for that reading. It is delegation, not an owner decision on Always Allow. Scope: the three non-delete alerts of the helper KidsMediaLib only. Reversible in the helper's Privacy settings (steps in `shortcuts/README.md`, section "Always Allow").

Host: Mac Studio, macOS 27.0.1, Shortcuts 10.0, logged-in GUI session. Every run here was interactive (verified interactively only; nothing ran under launchd).

## Stage 1: the cause of a missed link

`stage1/` holds 8 traced cycles (create, share, one read-only fetch of the record API, delete by exact name) on `KidsMediaLibProbe2`, with the watcher as it stood. `run-trace.jsonl` has one line per library op (24 lines): alerts seen with first and last second and buttons, buttons pressed with their second, clipboard change counts, `public.url` presence, polls needed.

Result: 8 of 8 share runs returned a valid link and record API HTTP 200 with name `KidsMediaLibProbe2`. Misses by class, counted from the trace:

| class | count in 8 runs | what the trace shows |
|---|---|---|
| watcher race | 0 | each alert seen once (`count` 1) and pressed once; the two share alerts were pressed 1.0 to 2.3 s apart |
| alert never shown | 0 | both share alerts (create iCloud link, copy to the clipboard) appeared in every run, at 13.1 to 13.5 s and 14.0 to 15.5 s |
| clipboard read too early | 0 | `pollsNeeded` was 1 in all 8; change count rose by exactly 1 per run |
| empty link item | 0 | `publicUrlPresent` true in all 8 |
| Apple-side wait | 0 | share took 17 to 18 s per run |

So the current helper and watcher have no miss to reproduce. The earlier misses (10 runs in the first live test: 4 returned nothing, 6 links not captured) map to helper builds that no longer exist, found by iteration and not by a trace: a Stop and Output of the bare URL item writes no output file (4 runs); converting the link to Text makes Shortcuts load the web page (1 run); reading the plain-text flavour of the clipboard is empty because Copy to Clipboard leaves only `public.url` (1 run). The fix at the source is the helper design committed earlier (Copy to Clipboard of the link item, then Stop and Output of fixed text; the command reads `public.url`). I did not re-run the old designs: each run makes a public link.

One defect found and fixed in this task, in the tracing itself: the run-log function read its arguments from the wrong offset and failed silently, so the first untraced attempt (`untraced-first-attempt/`, 4 links, killed after the trace file stayed missing) has no trace. The eight traced runs were done again after the fix.

## Stage 2: quiet

Setup (`stage2-setup/`): one cycle with `--always-allow` on create and share (delete stayed on Delete). Pressed, each once, on KidsMediaLib only:

1. "Allow “KidsMediaLib” to share 1 text item with “Shortcuts”?" on a create run: Always Allow at 0.5 s.
2. "Allow “KidsMediaLib” to create iCloud link?" on a share run: Always Allow at 13.4 s.
3. "Allow “KidsMediaLib” to copy 1 url, 1 text item, and 423 shortcuts to the clipboard?" on a share run: Always Allow at 14.5 s.

Delete Always was never pressed. Nothing was pressed on any other shortcut.

Result after that:

- Alert 1 is quiet. Later create runs show no alert, and the second alert of a delete run ("share 1 text item and 423 shortcuts") no longer appears (`stage2-after-always/`, `stage2-five/`).
- Alerts 2 and 3 return on the next run with the same four buttons (`stage2-after-always/run-trace.jsonl`: both seen again at 13.1 s and 14.0 s).
- With `--no-press`, share stops at its 100 s bound: `stage2-five/run-trace.jsonl` line 2 shows alert 2 seen 217 times from 13.3 s to 99.6 s, nothing pressed, helper exit 142, no link. I did not press Always Allow a second time and did not repeat the run. The required five watcher-free share runs are therefore BLOCKED.
- The helper's Privacy section does list "Allow Create iCloud Link for Shortcut to use" and "Allow Copy to Clipboard to use". Why they still ask is not known. A guess: Apple asks again for each new link.

`stage2-five/` also holds a second share run that I stopped by hand with `pkill` after the first one hung; its trace line has no watcher result. A link may or may not exist for it.

## Stage 3: the rewired script, end to end

`tools/share-shortcut-icloud.sh --no-record` ran once for real, without `--ui` (`stage3/`): exit 0, 38 s, link `ded445aa91f6418d8cdc14777dd9ac93`, record API 200 with name `KidsMediaSetup` before and after the delete of the library copy, `recorded` false. `git status --short web/` is empty, and the blob of `web/secure-state.js` equals HEAD. The recorded link stays the one that was deployed. The new link is live and not recorded.

## Share runs and link ids

Budget in the job: 8 + 5 + 1 share runs. Made: 4 (untraced attempt, killed) + 8 + 1 (setup) + 1 (after Always Allow) + 1 (stage 3) = 15 links, plus one stopped run whose link, if any, is not captured. That is over the budget by 1 (or 2). The overrun is the untraced attempt.

All captured ids are in `links.txt` of each folder. None was stopped with Stop Sharing, so every one is still live. All but stage 3 point to an empty shortcut named `KidsMediaLibProbe2`; stage 3 points to the KidsMediaSetup shortcut.

## Left on the Mac

Library: `KidsMediaLib` (the helper) and the empty folder `KidsMediaLibProbeFolder`. Nothing else was added. Always Allow stands for alert 1 (and was pressed for 2 and 3, which still ask).
