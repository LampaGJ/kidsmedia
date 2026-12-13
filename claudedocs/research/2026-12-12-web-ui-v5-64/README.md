# Build 5.64.0 (#109): proof, measurements and screenshots

Playwright WebKit (webkit-2388), a mocked box API, `quiet(context)` on every context (no test sound). The iOS Simulator was not used. Real touch, real sound, real AirPlay and a real Apple TV are not proven here.

## Files

| File | What it is |
| --- | --- |
| `make-fixture.mjs` | Builds the small library, media and profile the scripts run against (`/tmp/p109`). |
| `measure.mjs <base-url> before\|after` | Measures the boxes and the colours; writes `measure-<label>.json` and the `<label>-*.jpg` screenshots. |
| `summarise.mjs before\|after` | Prints one line per measurement; its output is saved as `summary-before.txt` and `summary-after.txt`. |
| `proof.mjs <base-url>` | 123 behaviour checks at 768x1024, 1024x768 and 390x844; writes `results.json` and the popup screenshots. |
| `emoji-filter-variants.mjs` | Renders five filters on the selected tab's emoji (`screenshots/emoji-filter-variants.png`); the chosen one is `grayscale(1) brightness(.35)`. |
| `screenshots/` | `before-*` and `after-*` (home, movie, long movie, show, both selected tabs), `popup-*` (card and movie page: open, sent, refused), `icons-dpr1.png` and `icons-dpr3.png`. |

Re-run: start `python3 -I tools/dev-server.py --data <data> --media <media> --web web --port 8761 --no-state`, then `node proof.mjs http://127.0.0.1:8761` (the "before" numbers need a server on a checkout of `64ac853`).

## Results (final build, 5.64.0)

| Gate | Result |
| --- | --- |
| `node --test tests/lib.test.mjs` | 316 pass, 0 fail (305 before) |
| `proof.mjs` (new entry points, dock, pills, cards, toggle) | 123 of 123 |
| `2026-12-12-apple-tv-handoff-ui/proof.mjs` (the player path) | 96 of 96 |

| Measure | Before | After |
| --- | --- | --- |
| Card fill against page background, 768x1024 / 390x844 / 1024x768 | 1.45 / 1.45 / no card in view | 2.27 / 2.25 / 2.31 (1.56x and 1.55x where both exist; the brief asked for 1.3x) |
| Text on the card: title / facts / gold | 11.5 / 7.8 / 7.9 | 7.34 / 4.97 / 5.08 (all at least 4.5) |
| Score pill height, 768x1024 / 1024x768 / 390x844 | 34 / 41.8 / 34 px | 44.5 / 54.25 / 44.5 px |
| Pill centre minus facts-text centre | +5.53 / +1.93 / +0.28 px | -0.01 / 0 / 0 px |
| Dock on a movie page and a show page | 768x79.95 (all sizes: 1024x98.39, 390x75.98) | 0 px tall, `inert` true, at all three sizes |
| Dock on Home | 768x79.95, toggle 544x67.95 (settled) | identical |
| Selected tab label on the gray end `#cfcfd6` | n/a (white fill, dark label) | 13.55:1 (21:1 on the white end; the brief asked for 7:1) |
| Movie row, Play / Restart / Apple TV / AirPlay, 768x1024 | 257x92 / 207x92 / n/a / 203x92 | 264x92 / 207x92 / 92x92 / 92x92 |
| Movie row, 390x844 | 142x88 / 88x88 / n/a / 88x88 | 144x88 / 58x88 / 58x88 / 58x88 |
| Smallest new tap target | n/a | 56 px (card corner), 58 px (movie row), no overlaps, none outside the card or over text |

Notes on the table: the 1024x768 "before" capture found no card in view (a gap of the capture, not of the page). The dock's "before" toggle width in `summary-before.txt` (526 and 566 px) was caught mid pop-in; a settled read of both builds gives 544x67.95 at 768x1024 and 366x63.98 at 390x844.

## Decisions (each reversible)

- The footer is hidden with `visibility: hidden`, a zero height and `inert`, not `display: none`: `display: none` replayed the first-load pop-in (`toggle-pop`, #49) on every return to Home (measured).
- The pages' bottom padding drops `--dock` (the page is never shown with a footer now), so no empty strip is left.
- The movie row's AirPlay is icon-only (four buttons would crush Play: the first draft left Play 42 px wide at 390 px).
- The Apple TV box is 12 units tall (the first 10-unit slab read as a flat bar at 38 px).
- The emoji in the selected tab is darkened with `grayscale(1) brightness(.35)`; a flat `brightness(0)` made the television a black square.
- `--ep-pad` is 40 px (the shadow reaches 16 + 30 - 6 = 40 px); the wider `.ep` box takes no tap.
- The page buttons open on the click (a scroll that starts on a card must not open a popup); the scrim closes on the click too.

## Not done or not proven

- Real touch (a small finger's first hit on the new buttons), the real sounds, AirPlay, and a real Apple TV starting the film at the saved place.
- The probe cap of 12 reads before the first edit was exceeded; the run was long and the brief wide.
- The five commits for the code were cut from one working tree by applying the hunks of each group in turn (the suite ran green at each: 306, 307, 310, 311, 316). The card commit leaves the card's corner AirPlay button 30 px out of place until the next commit (its message says so).
