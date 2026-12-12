# Player responsiveness (#103), measured before and after, build 5.60.0 to 5.61.0

Playwright WebKit (`webkit-2388`, the cutout project's `playwright-core`), every context wrapped with `quiet()` from `../_harness/quiet.mjs`, no iOS Simulator. A 120 s 1280x720 H.264 test pattern stands in for a film (`Movies/Test/Test.mp4`, made with ffmpeg in a temp folder, not tracked). The before runs use a pristine copy of `web/` at `c8eb2d6` (`git archive`); the after runs use the edited tree.

| File | What it holds |
| --- | --- |
| `measure.mjs` | The measurement script: `node measure.mjs <baseUrl> <before\|after>`. Sections: `ready` (when each control stops moving and answers a touch after the player opens), `bar` (the `.pbar` rect against `innerHeight`, the picture's own rect, a 34 px safe area, an emulated fullscreen), `lat` (touch to controls, real taps and held presses), `centre` (a tap on the blank hidden layer), `jank` (frame times through fade cycles, with and without `backdrop-filter`), `gate` (palm radius and a resting second finger against the click gate). |
| `centre-check.mjs` | A tap at the screen centre while the controls are hidden: the controls show, the play state does not change, which element the click landed on, and that the next tap on Play still pauses. |
| `summarise.mjs` | Prints before and after side by side from the two `results-*.json` files. |
| `results-before.json`, `results-after.json` | Raw output of `measure.mjs`. |
| `centre-before.json`, `centre-after.json` | Raw output of `centre-check.mjs`. |
| `summary.txt` | The output of `summarise.mjs`. |
| `screenshots/before-<size>.jpg`, `screenshots/after-<size>.jpg` | The paused player with the controls shown, at 820x1180, 1180x820, 393x852 and 852x393. Only iPhone portrait differs (buttons above the timeline). |

## How to read the numbers

- `real` presses are Playwright's `touchscreen.tap`: real touch events, but press and release only 0 to 5 ms apart. `held` presses are synthetic pointer events with a 120 ms hold (about what a child's tap lasts), then release and click. Playwright cannot hold a real touch. The held rows are where the old release-time behaviour shows.
- `visible_and_hit_ms` is the first frame, counted from the press, where the layer is at least half opaque and the Mute button answers `elementFromPoint`.
- `not_ready_for_ms` is how long after the player opened a control kept moving, was smaller than at rest, or was not fully opaque. The Play button reads about 2.4 s both before and after because its one-breath pulse (`bigplay-pulse`, 2.8 s at `--spd` 2) grows it to 110%; its centre never moves (0 px) and it is never smaller than at rest after the fix.
- The fullscreen rows are emulated: Playwright's WebKit has no element fullscreen (`document.fullscreenEnabled` is false), so the UA stylesheet's `:fullscreen` declarations are applied to the stage. Real fullscreen needs the iPad.
- The `jank` rows are headless WebKit on a Mac at 60 Hz. Repeated identical runs differ by more than the blur on/off difference, so they cannot rank `backdrop-filter`.
- The safe area is simulated by setting `--sab`, `--sal` and `--sar` on `:root`; Playwright's WebKit reports `env(safe-area-inset-*)` as 0.
