# Player tighten (#112, build 5.65.0)

Playwright WebKit only, `quiet(context)` on every context (`../_harness/quiet.mjs`), the box API mocked with `page.route`, no iOS Simulator, no real Pi. Before = the 5.64.0 files (served on :8763), after = the 5.65.0 files (:8762). Every number below is in `results/*.json`; `results/summary.txt` is `node summarise.mjs` over `before.json` and `after.json`.

## Files

| File | What it is |
| --- | --- |
| `probe.js` | Injected before the app loads. Wraps `addEventListener/removeEventListener`, `setInterval/clearInterval`, `setTimeout/clearTimeout`, `requestAnimationFrame/cancelAnimationFrame`, `ResizeObserver`, `createElement('video')`; keeps live counts by kind and by first app.js/lib.js/sfx.js line; forces a collection (`__probe.gc()`) so a retained detached tree shows and an unreferenced one does not. |
| `measure.mjs` | The run: baseline, 20 open/close cycles (10 movie, 10 episode), 5 send-to-TV cycles, the work under the player (sensor events at 60 Hz), tap-to-state-change and tap-to-frame latency while a video plays (20 samples each), the Apple TV popup on a slow box, 32 s of playback against a real state service. Heartbeat in `reports/.progress/player-tighten-<label>.json`. |
| `summarise.mjs` | Prints before and after side by side (`results/summary.txt`). |
| `close-controls.mjs` | Part 2: every close or back control in every player state, 1024x768 and 768x1024, movie and show; `results/close-controls-{before,after}.json`, `screenshots/close-*.jpg`. |
| `verify-covered.mjs` | The page under the player: scroll position and pixels before the player opens against after it closes; `results/covered-{before,after}.json`. |
| `gc-experiments.mjs` | Which `<video>` feature WebKit keeps alive (none of the app's attributes or listeners does; a plain removed video is collected 3 of 4 times). |
| `icon/`, `reference/` | Part 1: the owner's reference PNG, the potrace script and its output, the proof script and screenshots. |

Reference image sha256: `50394c35945ddb055d72444182fddadc5dfdc49b01cd608442c2cbbd27973eb5` (`reference/apple-tv-reference.png`).

Re-run from the repo root: serve a fixture library (`python3 -I tools/dev-server.py --data <data dir> --media <media dir> --web <web dir> --port <port>`; this run used one fixture library under `/tmp/p112` for both builds, `web/` for 5.65.0 and an export of `git show 374bf0c:web` for 5.64.0, and `tools/state_service.py` on its own port for the playback section), then `node claudedocs/research/2026-12-12-player-tighten/measure.mjs http://127.0.0.1:<port> <label>` and `node claudedocs/research/2026-12-12-player-tighten/summarise.mjs`. `MERGE=1 ONLY=cycles,send` or `ONLY=playback PBASE=<state service url>` re-runs only those sections into an existing results file.

## Part 1: the Apple TV badge

`ICONS.appletv` is a two-layer entry (`['layers', [[badge path, '#1c1c1e', 'rgba(255,255,255,.28)', .6], [glyph path, '#e8e8ed']]]`) traced from the reference: a squircle 22 of 24 units wide (the rim included) and the apple, its leaf, a "t" and a "v" as four closed shapes at 1.15 times the traced pair size. Real sizes: 38 px in the player (64 px button), 30 px on the episode card (56 px), 40 px on the movie row. Proof screenshots: `screenshots/icon-*` (movie row, episode card, player buttons, in 768x1024 and 1024x768); sizes in `icon/proof-icon-results.json`.

## Part 2: close controls

No second control exists in the page. In every state the only close control the finger can hit is the player's own round "Close the player" button:

| State | Hittable close or back control |
| --- | --- |
| Page before play | the page's round "Go back" (`backBtn`) |
| Playing, controls shown | the player's "Close the player" only |
| Playing, controls hidden | none (the bar is `opacity:0` and `visibility:hidden`; a tap on the stage shows it) |
| Paused | the player's "Close the player" only |
| Apple TV popup open | the player's "Close the player" only (the popup's scrim sits under it) |
| After the fullscreen request | the player's "Close the player" only (Playwright WebKit refuses element fullscreen: `document.fullscreenEnabled` is false, so this state is the same as playing) |
| Magic on | not rendered: it needs a camera and Playwright WebKit has none. A text search of `web/vendor/magic/` for close-like strings finds none. |

The page under the player: at 5.64.0 the page's round back button had `visibility: visible` while the player was open and was covered by the player (`elementFromPoint` at its centre returned an element inside `#player` in every state, so it never took a hit). At 5.65.0 the covered page is `visibility: hidden`, so it cannot show through or take a hit at all; its layout is unchanged (the back button's rect is `[14,26,80,80]` in both).

The second round control the owner sees is therefore almost certainly Safari's own exit-fullscreen control, which iPadOS draws over an element in fullscreen (`enterFullscreen`, `web/app.js:398`, asks the STAGE for fullscreen). Page code cannot render, hide or move it, and Playwright WebKit cannot show it. Nothing about fullscreen was changed. Trade-off for the owner: keep element fullscreen (the Safari control stays beside ours), or stop asking for fullscreen and run the player as the full-window page it already is (one control, no system chrome, but Safari's address bar and tab strip stay unless the page is a home-screen app).

Not verified here: how the real iPad draws that control.

## Part 3: leaks and slow taps

Before and after (Playwright WebKit, headless; rows from `results/summary.txt`):

| Measure | 5.64.0 | 5.65.0 |
| --- | --- | --- |
| 20 open/close cycles: detached listeners (movie 1-10, episode 11-20) | 43 to 430, 473 to 860 | 0, 0 |
| 20 cycles: ResizeObservers | 3 to 22 | 2 to 2 |
| 20 cycles: window, document, other listeners, intervals, timeouts, rAFs | flat | flat |
| 20 cycles: DOM nodes | flat (173, 425) | flat (174, 432) |
| 20 cycles: `<video>` elements collected after a forced collection | 0 of 21 | 20 of 21 |
| 5 send-to-TV cycles: detached listeners, ResizeObservers | 49 to 245, 3 to 7 | 0, 2 |
| Work under an open player, sensor events at 60 Hz: rAF per second, sensor listeners | 50.3, 2 | 0, 0 |
| Sync requests to the box in 32 s of playback | 4 | 0 |
| localStorage writes in 32 s of playback | 14 | 8 |
| Apple TV popup, first open, box scan takes 900 ms: rows visible (median, p95 ms) | 1816, 1822 | 4, 7 |
| Tap to state change while playing, play/pause (median, p95 ms) | 2, 4 | 1, 3 |
| Tap to state change, seek bar | 0, 1 | 0, 1 |
| Tap to state change, Apple TV button | 2, 5 | 2, 3 |
| Tap to state change, mute | 1, 3 | 1, 2 |
| Close button to player hidden (median, p95 ms) | 4, 11 | 8, 13 |

Found and changed:

- A closed player stayed in memory (its stage ResizeObserver was never disconnected, the magic mode's window and video listeners had no owner). One `AbortController` per player now owns the listeners on window, document and the video; `stop()` aborts it and disconnects the observer; every leave path goes through `stop()`. The `window.__kmMagic` debug handle is released on close. A second play link saves the first film's place first.
- The tilt and shake sensors ran at 50 frames a second under a playing film. `applyWobble()` now stays off while a player is open and comes back on close.
- The sync talked to the box during playback. It now waits while a film streams; a pause, the end and the close each ask for one.
- The Apple TV popup waited for the scan before drawing rows. It now draws at once from the cached list (last list the page saw, filled by one plain cached read a few seconds after the page is up).
- The covered page is `visibility: hidden` while a player is open. Scroll: closing returns the page at the top by design (`unlockPage`), the same at both builds; `results/covered-*.json`.

Tap latency was already small at 5.64.0 in headless WebKit (medians 0 to 2 ms), so the under-100 ms acceptance holds before and after. The close path got a few ms slower (median 4 to 8 ms: the page under the player is painted again on close); it is far inside 100 ms.

No per-`timeupdate` cost was found: `timeupdate` fired 127 times in 32 s, the position is saved every 10 s, and 8 localStorage writes in 32 s were measured after.

## Could not be run or verified

- Magic cycles (open and close with the camera): WebKit in Playwright has no camera; skipped. The magic listeners are covered by the session signal and a source pin in `tests/lib.test.mjs`, not by a measured cycle.
- Real fullscreen and Safari's own exit-fullscreen control; real touch latency (palm-rejection and click-guard paths are untouched and unmeasured); real sound; the Pi's Wi-Fi under a real stream. Nothing here says a fix works on the iPad.
