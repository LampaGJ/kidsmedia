# Detail page headers and the two-row player title (#113)

Proof that the show page header, the movie page header and the player title meet the seven rules in #113. Everything runs in Playwright WebKit (webkit-2388) with every context wrapped in `quiet()`; no iOS Simulator, no Safari.

## Files

| File | What it is |
| --- | --- |
| `make-fixture.mjs` | Builds the test library: short and very long titles, a show with seven seasons, an episode with a long three-part player title. |
| `measure.mjs` | Opens 24 page cases (2 page types, 3 sizes, 4 or more titles) and 15 player cases; writes `<label>.json` and `screenshots/<label>-*.jpg`. Progress goes to `/tmp/p113/progress`. |
| `summarise.mjs` | Reads `<label>.json`, prints one ok or FAIL line per case and a tally per rule. |
| `before.json`, `summary-before.txt`, `screenshots/before-*` | The run on the unmodified code (the commit before this work). |
| `after.json`, `summary-after.txt`, `screenshots/after-*` | The run on the final code. |
| `extra-sizes.mjs`, `extra-sizes.json`, `screenshots/extra-*` | Four more sizes (844x390, 834x1194, 1194x834, 1366x1024): overlap, one left edge, no horizontal scroll. |

## Re-run

```
node claudedocs/research/2026-12-12-detail-headers/make-fixture.mjs /tmp/p113/data /tmp/p113/media <a small mp4>
python3 -I tools/dev-server.py --data /tmp/p113/data --media /tmp/p113/media --web web --port 8771 --no-state
node claudedocs/research/2026-12-12-detail-headers/measure.mjs http://127.0.0.1:8771 after
node claudedocs/research/2026-12-12-detail-headers/summarise.mjs after
```

## Results (cases passing, before then after)

| Rule | Before | After |
| --- | --- | --- |
| R1 Back and Search overlap nothing | 4/24 | 24/24 |
| R2 poster, controls row and list share one left edge | 2/24 | 24/24 |
| R2 and one right edge | 12/24 | 24/24 |
| R3 facts are plain text, each fact whole | 4/24 | 24/24 |
| R4 the primary label is whole (scrollWidth within clientWidth) | 7/24 | 24/24 |
| R4 the icon buttons are one size, none faded | 18/24 | 24/24 |
| R4 Restart is hidden when there is nothing to restart | 0/3 | 3/3 |
| R5 the controls row sits directly above the grid on its margins | 0/12 | 12/12 |
| R6 no gap above two spacing units | 21/24 | 24/24 |
| Title takes at most 3 lines | 12/24 | 23/24 |
| First episode row visible at 1024x768 | 4/4 (90 px of the first card showing for the longest title) | 4/4 (at least 269 px showing) |
| Player title at most 2 rows, never a 1-row ellipsis | 3/15 | 15/15 |
| Player episode code whole | 9/9 | 9/9 |
| Player buttons do not move between a 1-row and a 2-row title | 15/15 | 15/15 |

The one open case is `390x844 movie-narnia`: "The Chronicles of Narnia: The Lion, the Witch and the Wardrobe" takes 4 lines at the 22 px floor in a phone-portrait info column.

## Decisions

- Both pages share one grid: poster left; info column (title, one facts line) over the action row. The page starts under the Back and Search row.
- Merged or removed: the two old heads and their negative margins, the movie page's pills and score box, the faded Restart, the labelled Restart and Random, the PLAY row's container queries, the movie page's fit-to-screen block.
- The facts dash hangs in the gap before the later fact and is clipped at a line start, so a line never ends in a dash and a fact never breaks inside.
- PLAY shows PLAY over the episode code (the movie: "at 1:01"); never an ellipsis; at most 420 px wide.
- The player title is one text node in a two-line clamp; the code is a separate no-wrap item; the title box is absolutely placed so the buttons do not move.
- The poster is modest on the show page (15 vw landscape, 18 vw portrait iPad, 24 percent on a phone) so the first episode row shows; the movie poster is larger.
- Title size comes from the title's length and the column's width (container units), with a 22 px floor.

## Not proven

Real touch on an iPad, real fonts at real sizes (WebKit here uses the same engine but not the device's rendering), the container-unit title fit on a real Safari, and the real AirPlay and Apple TV buttons.
