# #33 modal search: evidence (2026-12-09)

`measurements.json`: per size (393x852, 834x1194, 1180x820, 844x390 frames in the iOS Simulator, Safari 26.5): footer pill left and right gap against the
viewport and the first poster, backdrop-filter and mask-image elements on the home page (plain and scrolled) and with search open, `elementFromPoint` at the
footer with search open (`sscrim`), the close button and glyph sizes, and the state after closing. `screenshots/`: home scrolled and search open and scrolled
at the four sizes. `shot.mjs`: the one-session WebDriver screenshot helper used (the older snap.sh grabbed the wrong Safari tab).
