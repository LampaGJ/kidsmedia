# Show header (#81) and toggle / search (#82): notes for the merge

Written for the coordinator, who bumps the build id and edits docs/web-ui.md. Harness: `show-header.mjs <base-url> <tag>` (WebKit through cutout's playwright-core, `quiet(context)` on every context); results in `results-before.json` and `results-after.json`; screenshots are the few small 1x JPEGs in `screenshots/`.

## #81 lines for docs/web-ui.md

- Score line: a white, filled star (the icon table's `star`, 0.9em, inside the nowrap piece with the number) leads the score in a show's facts line and in every episode row: `[star] 8.7 - 7 seasons - 176 episodes`. The facts line is 14% smaller: portrait 22 to 38 px becomes 19 to 33 px (`--meta-show`), landscape 22 to 30 px becomes 19 to 26 px; the movie page keeps `--meta-2c`.
- The info column beside the poster is one flex column (title, facts, Resume | Random row, controls row) as tall as the poster; the controls row has `margin-top: auto`, so its bottom edge is the poster's bottom edge (within 0 px at iPad portrait, iPad landscape, iPhone landscape). No rule under the row: a rule would sit below the poster's edge; the list's own top margin is the space under it.
- Controls row `.ctrl`: seasons at the left (they scroll sideways in their own area, no wrap), sort control at the far right (`flex: none`), `justify-content: space-between`, one height (`--ch`: 72 px, 64 px on a phone on its side). Exception: on a phone in portrait the column beside the poster is about 160 px wide, so the info column dissolves into the header grid and the row takes the header's whole width under both poster and text; its bottom is then 163 px or more under the poster's.
- Actions row `.srow`: one row everywhere, a size container. Random keeps a fixed slot: its icon alone below a 400 px row, icon and 'Random' from 400 px (container query). Resume gives up its second line below 230 px and its words below 125 px. Without Resume Random is the gold primary, always with its word, at most 420 px wide.
- The dice icon is one path, a filled rounded square with six pips cut out (pips wound the other way, plus `fill-rule: evenodd` in CSS). Uses: the show page's Random button and the recents menu's Random row (both read `ICONS.dice`).
- Sort pop-out on a phone in portrait is moved out to the right margin and kept inside the left one (it ran 56 px off the left edge; 89 px before this build).

## #81 widths (px), Bluey with a Resume and Star Trek: TNG without

| size | row width | with Resume: Resume / Random | without: Random |
|---|---|---|---|
| iPhone portrait 393 | 161 | 85 / 64 (icons) | 161 (icon and word) |
| iPad portrait 834 | 367 | 267 / 88 (icon) | 367 (icon and word) |
| iPad landscape 1180 | 780 | 558 / 210 (word) | 420 (cap) |
| iPhone landscape 844 | 525 | 303 / 210 (word) | 420 (cap) |

## Gold as a fill or highlight today (#82 asks for the list; nothing below was changed except the toggle)

Kept gold (the thing to tap next): the primary Play and Resume buttons (`.resume`, `.mplay`), Random when it is the primary (`.srow .resumebox[hidden] + .rnd`, new in #81), the current card on /secure (`--latest-shadow`), the open search outline (`.sbar[data-open]`).

Gold elsewhere, left as it is for the owner to decide:

- Season buttons, selected (`.pill[aria-pressed="true"]`, app.css), and the grown-ups sheet's segmented control, selected (`.gu-seg button[aria-pressed="true"]`).
- Score chips on the movie page and in search results (`.chip`).
- The big home button (`.big`), the player's big play disc (`.bigplay`), the notch's Play triangle (`.stplay`), the newest recents tile's ring and glow (`.mini.latest`, `--latest-shadow`).
- Gold text: the 'Continue' label on an unfinished episode tile (`.contlabel`), the episode code in the player's title (`.ptitle .pt.keep`), the player's error line (`.perr`), the grown-ups link (`.gu-link`), the poster badge (`.badge`).
- The search field's caret is a darkened gold (`#9a6f00`, readable on white).

## What only a real device can confirm (#81)

- That the 1x WebKit layout matches iPadOS Safari and iOS Safari: the Mac WebKit has no Safari toolbar, no safe-area insets and no real `ui-rounded` font metrics (the 160 px phone column and the 400 px container threshold were set from it).
- That the sideways scroll of the season buttons feels right under a thumb (momentum, no accidental page scroll) and that a pill's press scale is not clipped at the scroller's edges.
- That the sort pop-out on a 393 px phone is comfortable, and on a phone on its side (390 px tall) it still runs below the screen as before.

## #82 lines for docs/web-ui.md

- The selected tab of the TV Shows / Movies toggle is white (`#fff`) with the dark ink the search field uses on white (`--bg`), not gold with brown. The fill is the button's `::before`; the motion kit still draws it with `--sun` (its text is held byte for byte), so `.toggle button[data-tab]::before { background: #fff }` overrides it by specificity. Size, shape, pop-in and pressed z-order are untouched.
- The sort pop-out already takes the toggle's glass since #70 (one source, `--glass-bg`, `--glass-blur`, `--glass-shadow`): computed background, blur and shadow of the home pop-out and the show page's pop-out are equal to the toggle's at the four sizes. Nothing changed. The long-press recents menu (`.tmenu`, cream) is not a sort pop-out and was left alone.
- The open search outline is one solid gold line: `box-shadow: 0 0 0 5px var(--sun), 0 8px 22px rgba(0,0,0,.5)`. There was never a gradient, conic ring, glow or second ring in the rules; the visible treatment was the black drop shadow, listed first, so it painted over the ring and darkened it (measured pixels: top `#ebc23a`, right `#dbb436`, left `#d1ac34`, bottom `#a98b2a`). The ring is first now and reads `#ffd23f` on every edge. The plain black drop shadow stays, as in the closed state; the closed state is unchanged.
- The outline's outer edge is 6 px inside the screen on both sides at all four sizes (#41), so the fix did not move it.
- Gold remains for: Play and Resume, a primary Random, the current card on /secure, the open search outline.

## What only a real device can confirm (#82)

- That the white tab with the dark ink reads well on the translucent glass over a bright poster under iOS Safari's own blur (WebKit on the Mac renders the same `backdrop-filter`, but not the Safari bottom-bar compositing).
- That the open search ring looks even on a real Retina panel (the 5 px ring was read at 1x here; at 2x or 3x it is 10 or 15 device pixels of the same colour).
