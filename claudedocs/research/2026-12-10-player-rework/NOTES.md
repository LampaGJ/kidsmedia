# Player rework notes (#72, #73, #74), for the coordinator to fold into docs/web-ui.md

Written by the build agent; the coordinator owns docs/web-ui.md and the build id, so neither is touched here.

## #72 (5.43.0): the player's close X is the Back button's twin

- `.player .round.close` (web/app.css) is `position: fixed` with the Back button's own variables: `top: calc(var(--sat) + var(--ctop))`, `left: var(--edgeL)`, `width`/`height: var(--sb)` (80 px; it was 64 px, in the grid). Same dark glass (`rgba(27,17,64,.86)`, 12 px blur) and 3 px white ring as `.round.back`; only the glyph differs. It keeps the 90 degree press rotation, the pop-in and `--z-pclose`. Like Back it is never transformed (a backdrop-filter surface).
- `.player` is now padded like the corner buttons (`--sat + --ctop` on top, `--edgeL`/`--edgeR` at the sides); its first grid column is `--sb` wide and 14 px from the title, its first row `--sb` tall, so the title and the stage cannot meet the button.
- WebKit, four sizes (393x852, 834x1194, 1180x820, 844x390): the Back box and the X box are both (x 14, y 26, w 80, h 80), equal to the pixel. Title left edge 98 (phone portrait) or 114 (the rest) before, 108 now; stage top 84 before, 116 now (the picture is 32 px less tall until #73 makes the stage fill the screen); stage side edges were `--padx` (24 or 40 px), now `--edgeL`/`--edgeR` (14 px). The "before" figures come from the old rules (padx + 64 + 10 for the title, 10 + 64 + 10 for the stage), not from a second run.
- Not provable here: Playwright WebKit has no safe-area insets, so the notch offsets in landscape on a real iPhone (`--sal`) are by the variables only.
