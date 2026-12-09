# Notch glow (#53, 5.21.0)

Scripts (WebKit via Playwright, a local test copy of `web/` on localhost, the seeded recents profile; each carries its own `@pocTriage` header):

- `metrics.mjs <base> <out.json>`: notch height, first tile top, first poster row, playback bars, triangle against the centre line. `before.json` is 5.20.0, `after.json` is 5.21.0.
- `shots.mjs <base> <dir> <tag>`: screenshots, `scrollWidth`, `elementFromPoint` probes around the tile.
- `profile.mjs <base> <dir>`: the gold ring and glow alpha at each distance, on black, white, page purple and pale yellow (`screenshots/profile.json`).
- `drop.mjs <base> <dir>`: per-frame rect difference between the tile and its glow through the notch's drop-in (1x and 20x slowed) and the frame strip.
- `hold.mjs <base>`: the same through the hold and the pop.

The design and the numbers are in `docs/web-ui.md`, section "The newest recents tile: gold ring and glow".
