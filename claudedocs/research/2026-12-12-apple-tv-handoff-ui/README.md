# The Apple TV button in the player (#105, Part B, build 5.62.0 to 5.63.0)

The screens of #105: a button after the Magic wand, a popup of Apple TVs, and the hand-off. Playwright WebKit (`webkit-2388`, the cutout project's `playwright-core`) with a MOCKED box API (`page.route` on `**/state/v1/atv/**`), every context wrapped with `quiet()` from `../_harness/quiet.mjs`, no iOS Simulator. The box side (Part A) was not needed and no Apple TV was touched.

| File | What it holds |
| --- | --- |
| `make-fixture.mjs` | Writes a tiny library: one movie and a two-episode show, each with its own path, so "back to the previous page" has a real movie page and a real show page to land on. |
| `proof.mjs` | The proof: `node proof.mjs <baseUrl> [outDir]`. `ONLY=geometry,states,flow,handoff,timeout` reruns some sections. 96 checks; exit 1 if one fails. |
| `results.json` | Raw output of the last full run: every check with its detail, the geometry at four sizes, the request log of the flow section, the hand-off bodies. |
| `screenshots/` | `list-<size>` (four sizes), `state-<looking, list-scanning, list, empty, error, sending, refused>-<ipad-portrait, iphone-portrait>`, `state-timeout-iphone-portrait`, `list-six-scrolls-iphone-landscape`. |

## How it was run

1. `node make-fixture.mjs /tmp/p105/data` and three copies of the 120 s test file from `../2026-12-12-player-responsiveness` (made with `cp -c`, not tracked) under `/tmp/p105/media`.
2. `python3 -I tools/dev-server.py --data /tmp/p105/data --media /tmp/p105/media --port 8757 --no-state` (a free port; `tools/dev-live.sh` and port 8199 were not touched). Stopped when the run finished.
3. `node proof.mjs http://127.0.0.1:8757`.

## What the mock does

`GET /state/v1/atv/devices` answers the cached list; `?refresh=1` starts a "scan" that stays `scanning: true` for a set number of polls (or until released); `POST /state/v1/atv/play` answers `ok:true` or one of the contract's refusals after an optional delay. Every call is logged with its time, so the section `flow` can prove the order (cached list, one refresh, polls) and the 2 s and 25 s rules.

## The numbers (final run on build 5.63.0)

- **Checks:** 96 of 96 pass.
- **Popup against the viewport** (three Apple TVs; six Apple TVs in the row below), 820x1180, 1180x820, 393x852, 852x393: inside the viewport and above the bar at all four. Popup 440 px wide on the iPad and on the phone on its side, 365 px (the bar's width) on the phone in portrait. Every row is 72 px tall. Six rows scroll inside the popup only on the phone on its side (max height 279 px); at the other three sizes all six fit.
- **The bar** is the same box with the popup closed, open and after it closed, and equals the #103 numbers (`../2026-12-12-player-responsiveness/results-after.json`) to the pixel at all four sizes: left, right, top, bottom and height differences are all 0. The bottom gap to the viewport is 14 px at all four sizes.
- **With Magic's own button shown too** (the worst case, five buttons) the group stays inside the bar at all four sizes; on the phone in portrait the first button starts 5 px inside the bar's left edge.
- **The press:** the popup is drawn 7 ms after the finger lands (one frame), the first row answers a hit test 25 ms after, and a row moves 0 px over 40 frames. The cached list is asked first; the refresh is one request; polls are 2004 and 2006 ms apart; with a box that never finishes, 14 requests in all and the last ask 24.1 s after the scan was asked for, nothing after.
- **Controls** are still shown about 10 s after the press while the film plays and the popup is open (the check is named "8 s" and only needs more than the 3 s clock), and fade 3 s after it closes. A press on the popup's own padding keeps it open; a tap on the picture closes it, does not pause the film, and does not press Play.
- **Position** (a film of 120 s): at 37.6 s the body says 37, at 3.2 s 0, at 115 s 0, at 30 s 30. The body has exactly `id`, `path`, `position`.
- **Hand-off** from a movie page and from a show page: while the box answers (0.7 s in the mock) the film plays on and the row says Sending...; on `ok:true` the film is paused, the player is empty and hidden, the page is `#/movie/m-test-film` or `#/show/s-test-show`, the place (the saved `pos:` entry) is written, and two of the app's own clips start (favorite-on and the route's page-back), swallowed by the test wrapper. A refusal keeps the film playing and the popup open with the box's message on the row. A box that never answers gives the row "The Apple TV took too long to answer." at 35.0 s, film still playing, player still open.

## What this cannot show

- The iOS Simulator is off limits, and Playwright's WebKit has no element fullscreen, no real AirPlay and no real Apple TV. A real finger on the owner's iPad, a real Apple TV with Infuse, the real box answering and the real sound are for the owner.
- `touchscreen.tap` presses and releases within a few milliseconds. A child's tap lasts about 120 ms; the popup opens on the press, so the length does not matter for opening, and a row sends on the click, after the release.
- The headless timings are one Mac at 60 Hz, not an iPad.
