# Web UI

A small, offline poster-grid site for young children, served by the Pi's nginx, and installable on
the iPad or iPhone home screen. Home is a grid of big posters with a strip of recently played titles beside the sort control and a Favorites row
(posters only, no heading) on top. Tap a movie for a huge Play button. Tap a show for its seasons and a grid of episode tiles. Play
always plays in the browser, in a full-screen video player that streams the file from the Pi.

There is no server-side code on the Pi. The page is static files, the library
index is one JSON file, and nginx serves the video.

## How it works

```
Mac (build time)                         Pi (run time)
tools/build-site.py  --writes-->  T7:/.kidsmedia/library.json + art/*.jpg
                                              |  mounted read-only at /srv/media
web/  --deploy.sh-->  /opt/kidsmedia/web      v
                              nginx :80   /         -> /opt/kidsmedia/web
                                          /data/    -> /srv/media/.kidsmedia/
                                          /media/   -> /srv/media/   (Range, 206)
```

| Path | What it is |
|---|---|
| `web/index.html`, `web/app.css`, `web/app.js`, `web/lib.js` | The app. Vanilla JS, ES modules, no build step, no library, no web font. |
| `web/apple-touch-icon.png`, `web/favicon.svg` | Home-screen and tab icons. `tools/make-icon.py` renders the PNG. |
| `tools/build-site.py` | Scans the library, writes the data bundle. |
| `tools/build-magic.mjs`, `web/vendor/magic/` | Builds the committed Magic runtime (cutout, the MediaPipe wasm and the model) and its `MANIFEST.json`; see "The Magic runtime" at the end. |
| `tools/dev-server.py` | Local stand-in for nginx, for testing on the Mac. |
| `rootfs/etc/nginx/sites-available/kidsmedia` | The nginx site. `provision.sh` phase 2b enables it and removes the stock page. |

Hand-written vanilla JS is deliberate. The app has to load fast over the Zero W's
Wi-Fi, work with no internet, and need no build tooling on the Pi. A micro-library
would add a vendored file and gain very little at this size.

## The interface (v2.6)

The v2 coverflow was retired on 2026-12-08 at the user's request (the grid is preferred). Its code and
CSS are removed, not hidden: git history (`7c4c644`) has it, and no `#/coverflow` route exists.

- **Footer.** The 📺 TV Shows / 🍿 Movies pill is fixed to the bottom of the screen: centred, at most 680 px
  wide, padded by `env(safe-area-inset-bottom)`, 64 px or taller targets (68 px on iPhone portrait, 79 px on
  iPad). It has its own dark pill background and no full-width strip. Every page keeps bottom padding equal to
  the footer height (`--dock`: one CSS calc of the safe area, 12 px and the toggle (its button's `min-height` plus the pill's padding, times `--ts`), so it is right from the first paint and no script measures it), so the last row is never hidden behind it. Since 5.64.0 (#109) the footer is on Home only: on a movie page or a show page it is hidden
  and inert and the page no longer reserves its height (see the 5.64.0 section at the end). Before that, on a detail page the
  footer stayed and showed the tab of that page's kind (a show pressed TV Shows); tapping a tab left the page for
  that tab's grid.
- **Home is "neither tab selected".** The brand button is gone. Home (Favorites, then everything) is
  the state with neither tab pressed, and it is where the app opens on every launch (the tab is no longer
  remembered). Tapping the pressed tab again deselects it and returns Home. That replaces the KidsMedia
  button. Logic: `nextScope` and `pressedTab` in `web/lib.js`.
- **No header.** Nothing sits at the top but the search button: no strip, no blur, no border. The home page
  keeps a clear zone under it so no row heading or link slides beneath the button. The search button stands alone
  in its corner on every page (the favorite heart moved into the title, see Favorites).
- **Search button and bar.** A round 72 to 88 px **white** button (solid white, the magnifier and the typed text in the deep purple `--bg`; no yellow in any state) floats in the upper-right corner
  (`position: fixed`, `env(safe-area-inset-top)` and the right inset, soft shadow, white ring). Tapping it
  grows the same fixed element leftward to the full width minus the page margin: a `width` transition
  (v5.1: 1.28 s open, 1.16 s close at half speed, a tiny spring on phones; the first version was 450 ms,
  `cubic-bezier(.34, 1.2, .64, 1)`, and the figures below are that one). The magnifier is the
  element's first child, so it rides the left edge. The open bar is white with a bold 32 to 46 px dark input,
  and an X on the right (closes; so do tapping the dimmed page and Escape). The input
  takes focus inside the tap so the keyboard opens at once. With `prefers-reduced-motion` the bar appears
  with a plain fade. The magnifier never spins or ticks (v5.1, owner). Search is modal (v5.2, #33): the results list sits over a blurred, dimmed full-viewport layer (see the v5.2 section).
  Measured in the iOS Simulator (iPhone 17 Pro, 402 px): width 112 px at 18 ms, 293 at 133 ms, 359 at
  233 ms, peak 373.7 at 333 ms, rest 370 px; the icon stays at offset 0 from the bar's left edge every frame;
  the content below moved 0 px and the page height changed 0 px.
- **Search results.** Each result is one big row, and the whole row is the link: the card poster
  (`art/<id>.jpg`, 96 to 120 px wide, rounded, lazy loaded, on a solid placeholder in the title's colour hint),
  the bold title, and a second line with the type and year ("TV - 1989", "Movie - 2019") plus the score chip
  when known. Matches are movies and shows, as before (case, accents and "The" ignored, at most 12;
  `searchHits` and `hitMeta` in `web/lib.js`). No match shows "Hmm, nothing found. Try another name!". The
  list scrolls inside a panel that ends above the footer. The input takes the whole bar apart from the X, and
  carries `inputmode="search"`, `enterkeyhint="search"`, `autocomplete="off"`, `autocapitalize="off"`,
  `autocorrect="off"` and `spellcheck="false"`. There is no microphone button; the iOS keyboard keeps its own
  dictation key.
- **HTTPS (not set up).** The Pi serves plain `http` on the LAN, which is not a secure context on a real iPad.
  Offline use (a service worker) and any future speech feature would need `https`. The shortest route is
  `tailscale serve` with a Tailscale certificate, or a certificate from a local CA that the iPad trusts.
- **Home.** Favorites row, then the grid of everything (movies and shows mixed, A to Z ignoring
  "The"). The rows appear only on Home, and only when they have something in them.
- **Favorites row.** Posters only, no heading, same card size as the grid, newest favorited first, and no space at all when there are none (the section is `hidden`; measured 0 px). The name is only the accessible label. Tapping shows below.
- **Favorites.** A heart sits at the END of the title on every show and movie page (`titleWithHeart` in `web/app.js`: the last word and the button share a `nowrap` span, so the heart never wraps alone). Inactive it is a bare 2.5 px outline in the pale secondary-text lavender (`--muted`, no circle, no background); active it is filled `--pink` (`#ff7ab8`) with a soft pink `drop-shadow` glow and a springy pop (the existing spring easing; off under `prefers-reduced-motion`). The glyph is .9em of the title, the tap box is at least 64 x 64 px (invisible padding), and the label reads 'Add to favorites' or 'Remove from favorites'. Contrast of `#ff7ab8` measured: 7.27:1 against `--bg` (#1b1140), 5.95:1 against `--bg2` (#2c1a6b), and 3.37:1 against the rendered background beside the heart on the Bluey page (pixel #444e75 sampled from the Simulator screenshot, where the title colour glow lightens the background). The first choice, `#ff5fa2`, gave 2.86:1 there, so it was lightened. A very bright title colour (for example a yellow hint) lightens that glow further; that case was not measured on screen. Movie pages use the same heart, so the position is the same everywhere. Tapping a favourite **movie** opens its page. Tapping a
  favourite **show** launches a **random episode** of it at once: uniform over every episode of the show,
  never the episode picked last time (`pickRandomEpisode` in `web/lib.js`). The tile is a play link chosen when
  the row is drawn, so the player opens inside the tap itself; the next pick is made right after.
- **Recents strip (v3.0).** The band between the sort control (left) and the search button (right) on Home, TV Shows and
  Movies holds mini tiles of what was played last (`renderStrip` in `web/app.js`; the pure parts `stripRows`, `stripFit`,
  `pressReducer` are in `web/lib.js` and tested). Newest play at the left; it never scrolls and is never
  clipped. Each tile is exactly as tall as the sort control (measured equal to 0 px), 12 px from the sort control and from
  the search button, 8 px between tiles; only the tiles that fit whole are drawn (re-measured by a `ResizeObserver` on the
  sort control and on rotation), in recency order: if the newest tile does not fit, nothing is drawn rather than skipping
  to a narrower, older one. There is one tile per show or movie (the newest play). A **movie** tile is the 2:3 poster; a
  **TV** tile is 16:9: the still of the episode that was played (`p` in the `recent:` entry, `{ "t", "p" }`), else the show
  poster cropped with `object-fit: cover` and the focus on the upper third. Tiles use the 300 px images (`art/`,
  `art/ep/`), never the hi-res art. A rounded corner and a 1 px `rgba(255,255,255,.18)` ring; no text, bar or badge. It is
  hidden on detail pages and while the search is open.
  - **Placement (v3.1).** `notchMode` in `web/lib.js` (pure, tested) decides from the gap width and the tile widths, and `stripFit` counts the tiles that fit. If at
    least 2 tiles fit in the gap between the controls (iPad, landscape), the strip stays there. If fewer than 2 fit (iPhone
    portrait: about 54 px free at 390 px wide, negative at 320 px) the strip is its own row, the first thing in the page,
    12 px under the corner controls and 12 px above the next section, with the same side margins as the grid and the same
    tile height as the sort control. It scrolls away with the page and never sideways. Only whole tiles are drawn, in
    recency order, never reordered to squeeze more in (a TV tile that does not fit stops the row even if a movie tile
    behind it would). A single recent title needs only 1 tile to fit the gap. The decision is re-run on resize and rotation;
    when nothing changed the DOM is not touched, and a change of placement is one synchronous update (no intermediate frame).
  - **Tap** opens the title page at its top (v4.2: a show page no longer scrolls to the played episode or flashes it; the big PLAY continues it, and the tile keeps its Continue label and unfinished marker). Old `#/show/<id>/at/<path>` and `/next` links open the plain page.
  - **Hold 450 ms** opens the play menu (v4.0, see the last section; v3.0 played directly). The hold is cancelled by a finger
    movement over 8 px, `pointercancel` or an earlier release. While held the tile shrinks to .94 over the 450 ms and a
    pink-white ring fills clockwise (a `conic-gradient` driven by an `@property` angle, CSS only); at the trigger it pops to
    1.06. The click that follows a hold is swallowed. The iOS callout, text selection, image drag and the context menu are off
    on the tiles and `touch-action: manipulation`.
  - **Keyboard and screen reader.** Tiles are links: Enter opens, Shift+Enter opens the menu. Labels read
    'Bluey, tap to open, hold for play, restart and random' and 'Up, tap to open, hold for play and restart'.
  - A play from a tile puts the title at the head of the recents, as any other play does.
- **No Continue row, no progress bar.** The old Continue row, its Clear link and the progress bar on posters are gone
  (their CSS and JS are deleted). The page cannot see how far a video got, so a progress bar was only ever "episodes
  tapped / episodes in the show"; the strip replaces it. The watched tick on an episode tile stays.
- **Spacing (v2.8).** Page side margin `--padx`: `clamp(24px, 5vw, 40px)` plus the safe-area inset (was 16 px): 24 px on an iPhone in portrait, 40 px on iPad and in landscape. Column gap `--gap` 18 px (21 px in landscape; was 12 and 14), grid row gap 30 px (was 20), episode tile gap `clamp(21px, 3.6vw, 33px)` (was `clamp(14px, 2.4vw, 22px)`). The rows share the grid's left edge (measured 0 px difference). The footer pill, the sort control and the search button use the same `--padx`.
- **Poster size.** Posters across: **3 in portrait, 5 in landscape** (`--n` in `web/app.css`, set by
  `@media (orientation: landscape)`; no JavaScript). Each card is the row width minus the gutters, divided by
  `--n`, in the Favorites row and the main grid. The row scrolls sideways beyond that
  with scroll-snap. Titles are bold, 20 px or the page's default, at most two lines.
- **Poster captions (v3.2).** A caption never breaks inside a word (`overflow-wrap: normal; word-break: normal; hyphens: manual`,
  and a hyphen in a title is a non-breaking hyphen). `fitCaptions` in `web/app.js` fits every visible caption in one batch:
  hidden probes carry each word at the default size (one write), their widths and each caption's box are read (one read),
  the pure `fitCaption` in `web/lib.js` decides, and the sizes and text are written (one write). The longest word sets the size:
  the default (20 px on phones, `clamp(20px, 2.8vw, 28px)`) when it fits, else the largest 0.5 px step that fits, never below 16 px.
  The words wrap to at most 2 lines; a longer title is cut after a whole word and ends in an ellipsis, and a last word plus its
  ellipsis that cannot fit is dropped. It re-runs when the grid is shown, resized or rotated (`ResizeObserver`), and does nothing
  when the sizes did not change. A caption may reach 3/4 of the column gap to the right. A single word wider than its card at
  16 px is kept whole and clipped (`data-fit="clipped"`) rather than broken; measured on a 320 px screen, 6 of the 129 titles
  (Abominable, Madagascar, Spider-Man) are that wide, none on 390 px, iPad or iPhone landscape.
- **Show page.** Poster on the left; to its right the title, "n seasons - n episodes", and the season buttons
  (big round numbers, one pressed). The episode tiles start below, full width. A big Back button, and Back
  works with the browser history: every screen is a hash route (`#/`, `#/movie/<id>`,
  `#/show/<id>[/<season index>]`, `#/play/<file path>`) so the iOS edge swipe and the on-screen button agree.
  `history.state` carries a depth counter; Back goes back when there is somewhere to go, else home.
- **Episode tiles.** One shape for every tile, 16:9. The picture is the episode's own **still** when the library
  has one (`still` in `library.json`), else the show's poster cropped to fill, so a grid that mixes the two does
  not jump. A big play icon sits in the middle, then "Title (S01E01)", a score chip and "22 min - 1991 - TV-G"
  (runtime, year, rating; an unknown part is left out with no stray dash). The whole tile is the play link. A
  green check marks a played episode. Grid: 2 columns in portrait, 3 in landscape, 1 below 380 px.
- **Looks.** `ui-rounded, system-ui`, weight 800, dark theme, sizes from `clamp()` and `vw` so the type and
  buttons fill the width. Touch targets 64 px or more, text 20 px or more. No `:hover` rules (touch has no
  hover); states are `:active` and `:focus-visible`. Only `transform` and `opacity` are ever animated.
- **Wording for children.** "Oops, this one won't play here." when a video cannot play.
- **Search** is the round icon in the top right; it opens a type-a-name box with results below.

Tests: `node --test tests/lib.test.mjs` covers the pure helpers in `web/lib.js` (progress, bar fill, random pick
with no immediate repeat, next unwatched, favourites toggle, recent list, storage-unavailable fallback, labels).

### Sorting, season filters and scores (v2.2)

- **Show page: one full episode list.** The season buttons beside the poster are **multi-select toggle
  filters**. None on means every season. Tapping one switches it on (strong white ring, sun-yellow fill),
  tapping it again switches it off, and several can be on at once. A small dashed "Show all" button appears
  only while a filter is on. There is no per-season page and no hard segmentation. An old link
  `#/show/<id>/<season index>` still works: it opens with that one season switched on.
- **Sort control.** One segmented pill, `[ symbol name | arrow ]` (v4.2: no chevron). The label shows the current mode with its symbol
  (Book A-Z, Calendar Year, Star Score; the show page's own Season/Episode order is a list symbol) and opens a springy menu that
  lists only the OTHER modes, each with its symbol, never the current one; the
  arrow (64 px wide, symbol only) flips direction (arrow up = ascending: A to Z, oldest first, lowest first; arrow down = descending),
  turning with a spring. Choosing a key starts at that key's default direction: **A-Z up, Year down (newest
  first), Score down (best first)**, Season/Episode up. The order is filter first, then sort. The sort is
  stable; ties fall back to season, episode, then title; an item with no year or no score is **always last**,
  in both directions. Pure functions in `web/lib.js` (`sortRows`, `chooseSort`, `flipSort`, `readSort`,
  `filterSeasons`, `toggleSeason`, `showEpisodes`) with tests in `tests/lib.test.mjs`, including a
  255-episode list.
- **Home screens.** The control floats in the **upper-left corner**, the mirror image of the search button
  (same height, same distance from the top and from its side edge, bright mint, soft shadow, no header
  strip). Keys: **A-Z** (default), **Year**, **Score**; under Year or Score each card shows the value. It sorts
  the main grid of the Home, TV and Movies views; The Favorites row keeps its own order (newest favorited first). It fades away
  while the search bar is open and is not used on detail pages.
- **Show page.** The same component sits inline in the info column under the season buttons, with
  **Season/Episode** (default), **A-Z**, **Year**, **Score**.
- **Remembered sort.** Stored per view (`all`, `shows`, `movies`, `show`) in the profile's `pref:sort:<view>` entries as
  `{ <view>: { key, dir } }`, in memory when storage is blocked. The shape did not change since v2.2, so an
  old value reads as it is; a value that is missing, malformed, has a key the screen does not offer, or has a
  bad direction falls back to the screen's default without an error (`readSort`).
- **Score chips (movie page and search only since 5.42.0, #76).** The movie page ends its facts line with the `★ 8.4` and
  `🍅 92%` (Rotten Tomatoes percent) chips, and a search result keeps its one chip. On a show page and in an episode row the
  score is plain text at the start of the facts line, see the #76 section at the end of this file.
- **Long lists.** The 255-episode Simpsons list builds each tile once and only re-orders them. Tiles use
  `content-visibility: auto` and lazy images; no animation touches layout.

### Who is using it, and where the data is kept (v2.7)

Every **device** is a user and nobody chooses, creates or manages anything: there is no profile screen, no avatar and no
switching in the UI. State lives on the Pi per profile, so a device sees the same favorites, recents strip and sorts on every
address (`http://192.168.68.54`, `http://10.42.0.1`, `http://kidsmedia.local`, the home-screen app). `localStorage` is only
the instant cache. Each page talks to its own origin's `/state/v1/` (contract: `docs/state-api.md`).

- **Fingerprint.** `deviceFingerprint` in `web/lib.js` builds one canonical ASCII string:
  `<kind>|<min>x<max>@<dpr>|c<cores>|t<touch>|d<depth>|<language>`, for example `iPad|834x1194@2|c8|t5|d24|en-US`. The kind is
  `iPad` when the UA says iPad or says Macintosh with more than one touch point (iPadOS Safari presents a Mac UA), `iPhone`,
  `Mac` (Macintosh without touch), `Android`, `Windows`, else `Device`. The screen (`screen.width`/`height`, not the window)
  gives min and max, so rotation, the keyboard and the home-screen window do not change it. No time zone and no UA version
  (an OS update or a trip must not make a new person). It is therefore the same in a Safari tab, in the home-screen app and on
  every address. Two identical devices (the same model, language and settings) share one profile: that is the accepted cost
  of the "obvious and easy" fingerprint.
- **Startup.** The page renders at once from the cache of the last known profile (`km.v1.device`, the mirrored id) or, on the
  very first launch, from the local-only `guest` namespace. Behind it, `GET /state/v1/whoami?fp=<fingerprint>` returns this
  device's profile (created the first time, named after the device kind). The returned id is mirrored in `km.v1.device` for
  offline use only: the fingerprint, not storage, is the identity (clear the storage and the same profile comes back, and its
  state is pulled again). If whoami fails the page keeps the mirrored id, or stays on `guest`, and asks again with the back-off.
- **Sync dot (removed in v5.2, #33).** It was a 10 px dot inside the footer pill at its far right edge: green saved, amber waiting to
  save, grey not connected (`S.ps.status()`: `synced`, `pending`, `offline`). The owner did not know what it was for and wants no
  newness indicator. The element, its styles and `paintMe()` are gone; the sync itself (`runSync`, `startSync`, the 30 s timer,
  `S.ps.cycle()`) is unchanged.
- **What is stored where.** On the Pi, per profile, as entries `key -> { v, at }`: `fav:<show|movie>:<id>`
  (true, or null when removed), `played:<file path>` (true; a path outside printable ASCII is percent-encoded),
  `recent:<show|movie>:<id>` (`{ "t": unix seconds }`; the strip shows the newest 20 titles by `t`, one tile per title; `p` is the played file, optional),
  `pref:sort:<view>` (`{ key, dir }`), `pref:ui`. Per profile in `localStorage` as `km.v1.p.<id>.<name>`: `state`
  (the cache the page reads), `outbox` (changes not yet acknowledged), `migrated`, `lastpick` (the last random
  episode, which stays on this device). Per origin: `km.v1.device` (the mirrored profile id).
- **Sync.** Every change is written to the cache and the outbox at once (the UI never waits). A cycle POSTs the
  outbox to `/merge` (in chunks under the 64 KB cap), replaces the cache with the merged state it gets back, and
  clears only the outbox entries the server acknowledged (a newer change to the same key stays). The greater `at`
  wins per key, so `at` is the clock but always above the key's previous `at` on this device. A cycle runs at start,
  when the page becomes visible, on `online`, 800 ms after a change, and every 30 s while visible; the screen
  redraws only when something differs. Another tab of the same profile is told by the `storage` event.
- **Offline.** A failed cycle (network error or a non-2xx answer) keeps the outbox, retries after 2 s, 4 s ... 60 s
  with jitter, and never shows an error or blocks the UI. The `guest` namespace never pushes; on the first successful
  whoami its entries move into the returned profile once, at `at = 1` (so anything the Pi already holds wins), flag
  `km.v1.guest.migrated`.
- **Migration.** The old per-browser stores (`km.v1.favorites|played|recent|sort|prefs`) become entries of the profile the Pi
  returned, once (`km.v1.p.<id>.migrated`; favorites and sorts at `at = 1`, so anything the server already holds wins; played
  and recent keep their own times). The old keys are never deleted: they stay as a backup.
- **Clocks.** Last writer wins by device clock. A device whose clock is far behind loses ties to others; the server
  clamps a clock that is ahead by more than 60 s.
- **Origins.** The identity does not depend on the origin, so `http://localhost:8099` and `http://127.0.0.1:8099` (or the Pi's
  IP and `kidsmedia.local`) are the same user; only the localStorage cache is per origin and it refills from the Pi.

### Home-screen app (PWA)

`web/manifest.webmanifest` (name and short name KidsMedia, `start_url` and `scope` `./`, standalone, any
orientation, dark background and theme colour `#1b1140`), icons `icon-192.png`, `icon-512.png`,
`icon-maskable-512.png` and the 180 px `apple-touch-icon.png` (all made by `tools/make-icon.py`), and the iOS
meta tags (`apple-mobile-web-app-capable`, title, `black-translucent` status bar, `viewport-fit=cover`,
`theme-color`). The page pads for every safe-area edge, uses `100dvh`, `overscroll-behavior: contain`,
a transparent tap highlight, and turns off the long-press callout and text selection on controls. nginx
serves `/manifest.webmanifest` as `application/manifest+json` (a `location` in the site file).

**No service worker, on purpose.** Safari only registers a service worker in a secure context (HTTPS, or
`localhost`), and the Pi is plain HTTP on the LAN, so one could never run. Without it the app needs the Pi to
be reachable for the page, the data and the video; there is no offline cache. To get one later, put HTTPS in
front of the Pi. The shortest routes are `tailscale serve --bg 80` on the Pi (a `https://<name>.<tailnet>.ts.net`
address with a real certificate, reachable from devices on the tailnet), or a local CA: make a certificate for
`kidsmedia.local` with `mkcert`, install the CA profile on the iPad, and add an `listen 443 ssl` server to
nginx. Neither is done here. Localhost-style testing of a worker is possible on the Mac only.

Bytes: grid cards use the small `art/<id>.jpg` (31 KB on average); a detail page loads the big poster
(170 KB on average), and the episode tiles reuse that same file, so a show page costs one image.

## Rebuild the data

The build runs on the Mac and no longer needs the T7. It reads any number of library roots
and writes to a directory of your choice (default `/tmp/kidsmedia-web-build`).

```bash
python3 -I tools/build-site.py \
  --root /Volumes/Media/KidsMedia/Videos \
  --root /Volumes/Process/KidsMedia-overflow/Videos \
  --artwork /Volumes/Media/KidsMedia/artwork \
  --hires /Volumes/Media/KidsMedia/artwork-hires \
  --ratings claudedocs/research/2026-12-08-web-ui-coverflow/ratings.json \
  --scores claudedocs/research/2026-12-08-web-ui-coverflow/scores.json
# to put it on the drive instead:  --out /Volumes/KidsMedia/.kidsmedia
```

Options:

- `ROOT` (first argument) and `--root DIR` (repeatable): library roots, laid out as
  `Movies/<Title>/...` and `TV Shows/<Show>/...`. The library is the union of all roots. The
  same relative path in two roots counts once. Default when none is given: `/Volumes/KidsMedia`.
  Paths in `library.json` stay relative to the T7 root.
- `--out DIR`: where the bundle goes. Default `/tmp/kidsmedia-web-build`. The old default (the
  drive) is now opt-in.
- `--artwork DIR`: poster source, laid out as `<Movies|TV Shows>/<folder name>.jpg`. If a title
  has no file there, the poster embedded in the first video (an `attached_pic` stream) is used.
  `DIR/manifest.json`, if present, supplies a year for movies whose folder name has none (only
  entries marked `"match": "exact"`).
- `--hires DIR`: high-resolution posters in the same layout, written by
  `claudedocs/research/2026-12-08-web-ui-coverflow/capture-hires.py`. Preferred over `--artwork`
  for both tiers, so the card and the big poster always show the same art.
- `--ratings FILE`: `ratings.json` from `capture-ratings.py`. Adds `rating` (movies and shows) and `year`
  (shows; episodes use the air year, see "Episode year" below). A value that is unknown is
  left out, never guessed.
- `--workers N`: parallel ffprobe/ffmpeg jobs, default 4.

What it does, in order:

1. Walks `Movies/<Title>/` and `TV Shows/<Show>/[Season N/]` in every root. It ignores dotfiles,
   `._*`, `*.part.mp4` and any `*.tmp.*` file, keeps only `.mp4` and `.m4v`, and skips folders
   with no finished video. A file that ffprobe cannot read is listed on stderr and left out.
2. Runs `ffprobe` on each file. Results are cached in `OUT/cache.json`, keyed by path, size and
   mtime.
3. Makes two images per title: a 300 px wide card, `OUT/art/<id>.jpg`, at most 40 KB; and a big
   poster, `OUT/art/hi/<id>.jpg`, at most 1500 px tall (never upscaled), progressive when
   `jpegtran` is installed, stepping quality then height until it is 250 KB or less. A title
   whose source is shorter than 600 px gets no big poster. Images for titles that no longer
   exist are deleted.
4. Computes `color`, a vivid dominant colour from the card (weighted hue histogram of an 8x12
   downscale).
5. Validates the result and writes `OUT/library.json`. A validation failure stops the run
   before anything is written.

The build is deterministic. The same trees give a byte-identical `library.json`. `generated`
is the newest video mtime, not the wall clock. Progress goes to
`reports/.progress/build-site.json` (and `.jsonl`) while it runs.

Measured, cold, on the Mac with both roots: 116 movies, 13 shows, 1273 episodes, 129 cards,
126 big posters took about 14 s. Big posters: 21.4 MB in all, 170 KB on average, 249 KB at most.
Cards: 4.0 MB, 31 KB on average.

### Episode stills

`claudedocs/research/2026-12-08-web-ui-coverflow/capture-stills.py` (`@pocTriage`, deterministic, no model call)
reads the pilot's winning frames (`results/sel_final_<show>.json` in `2026-12-08-episode-stills`), re-extracts
each from the video at the same time at 640 px wide (progressive JPEG, quality 80 stepping down to 50 until it is
40 KB or less) and writes `<dir>/<episode-id>.jpg` and `<dir>/stills.json`; a tracked copy is `stills-manifest.json`
(source video, time, quality, bytes, sha256 per still, and a replay record with input, code and output hashes).
The cached frame name `tNNNNNN.jpg` holds the time in **tenths of a second** (`t011220` is 1122.0 s). Run
`build-site.py --stills <dir>` to add `still` (`art/ep/<id>.jpg?v=<hash>`, additive and optional) to the episode
with that show id, season and episode number; it reports any that do not map. The pilot covers Batman: The
Animated Series season 1 (10 stills) and Bluey season 1 (10), 20 in all, 20 mapped, 639 KB (668 KB on disk).
Without `--stills` the build is unchanged.

### Where the scores come from

`claudedocs/research/2026-12-08-web-ui-coverflow/capture-scores.py` (`@pocTriage`, deterministic, never
prints a key) writes `scores.json`; `build-site.py --scores` merges it into `library.json`.

| Value | Source |
|---|---|
| Episode score (1097 of 1273 episodes) | IMDb average rating from the IMDb bulk datasets; where IMDb has no row, TVmaze `rating.average` (1 episode) |
| Show score (12 of 13 shows) and movie score (116 of 116) | IMDb average rating of the title |
| Movie `rt` (101 of 116) | The Rotten Tomatoes percent OMDb returns in its `Ratings` list |

- **Rotten Tomatoes** has no public API and no per-episode scores, so episodes use IMDb (and TVmaze).
- **Licence.** The IMDb datasets (`title.ratings.tsv.gz`, `title.episode.tsv.gz` from
  https://datasets.imdbws.com/) are for **personal, non-commercial use only**
  (https://developer.imdb.com/non-commercial-datasets/). This appliance is a family box, not a product. The
  two files are downloaded to `/tmp/kidsmedia-imdb/` (not tracked); `imdb-files.json` records each file's
  URL, size, sha256 and download date.
- **Minimum votes.** An IMDb average with fewer than 20 votes counts as unrated. In this data none of
  the 1722 episode ratings found is under 20 votes (2 are under 50, median 1857), so
  the threshold never fires here; it guards future titles.
- **Match method.** The library numbers episodes in aired order, but some shows were relabelled (Teen Titans,
  Simpsons 3 and 9) and sources differ between production and air order (Batman TAS, Star Trek TAS). IMDb's
  episode file has no titles, so TVmaze is the title check. (1) The IMDb row at the same (season, episode)
  is accepted only if TVmaze's episode at that number has a similar title (normalised, similarity >= 0.75):
  method `number`. (2) If the title disagrees, the show's TVmaze episodes are searched for the title, and
  the IMDb rating of the number found is used: `title`. (3) With no IMDb rating, TVmaze's average is used:
  `tvmaze`. (4) Otherwise no score: `none`. The method per episode is in `scores.json`.
- **Match counts** (all shows): number 981, title 115, tvmaze 1, none 176, of 1273. Weakest shows:
  Wile E. Coyote and Road Runner 0 of 50 (no IMDb id pinned, the umbrella series), DOUG 26 of 117
  (TVmaze numbering differs; left unscored rather than guessed), Batman TAS 85 of 109, Star Wars Rebels 69
  of 77, Pete & Pete 34 of 37. Everything else is complete (Bluey, Simpsons, Clone Wars, Teen Titans,
  Dinosaurs, TNG, Star Trek TAS and Prodigy). Per-show counts: `scores.json` `matchCounts`.

### Spoken prompt (v2.9)

Opening the search bar plays a spoken hint, "What do you want to watch?" (`web/audio/search-prompt.m4a`), spoken by the
Siri voice Nora. The clip is an authored capture: `tools/make-prompt-audio-siri.sh <siri-tts binary>` renders it once with
siri-tts-cli (hash-pinned in `web/audio/MANIFEST-siri.json`; the Pi only serves the finished file). One-off render of a
different wording or voice: `PROMPT_TEXT="..." ONLY=siri-nora OUT=/some/dir tools/make-prompt-audio-siri.sh <binary>`;
a new voice or wording is a new hash.
The page keeps one `<audio id="promptAudio">`, created inside the first search tap (iOS starts sound only inside a user gesture) and
reused, so a second tap restarts the clip and two never overlap; the file is not fetched at page load. The clip stops when a
character is typed, when the bar closes, when a result is tapped and when the player opens. A failed play (blocked,
missing file) is swallowed with one `console.debug`. A quiet speaker button (44 px glyph, 64 px tap box) at the right end
under the open bar, shown only while the field is empty, switches the hint off for the profile (`voicePrompt` in `pref:ui`,
default on; filled speaker = on, outline with a slash = off). Limits: it plays through the iPad speaker or its current
audio route; whether a muted iPad (silent switch) plays nothing is untested.

### Where the ratings and years come from

`capture-ratings.py` (same folder, `@pocTriage`, deterministic, no key printed) reads the ids that
`capture-hires.py` pinned and writes `ratings.json`. Shows take the TVDB content rating for country `usa`,
else OMDb "Rated"; movies take OMDb "Rated", else TVDB. N/A, Not Rated and Unrated are dropped. Year is the
TVDB first-air year (shows) or the folder-name / OMDb year (movies). One exception, written in the script:
the Road Runner show is pinned to the umbrella "Looney Tunes" series (1929), so its year is omitted. Result:
128 of 129 titles have a rating, 128 a year; 1223 of 1273 episodes carry a year.

### Episode year

The file `date` tag often holds a DVD release year (Batman: The Animated Series read 2003 for 1992 episodes), so
`build-site.py` picks the episode year in this order (`resolve_year`): (1) the TVmaze `airdate` year of the episode,
matched like the scores (number, then title corroboration; `capture-scores.py` stores it as `airYear`); (2) the show's
first-air year when TVmaze has no match for that episode; (3) the file tag, never when it is more than 5 years from the
show's reference year (then the year is omitted). `--years-manifest FILE` writes the source of every episode's year
(`episode-years.json`). Result: tvmaze 1188, show 35, none 50 (Wile E. Coyote: no tag, no show year); 1065 of 1273
years changed.

### Where the big posters come from

`capture-hires.py` keeps each title's identity from the artwork store (the pinned TVDB id, or the
IMDb id for the OMDb entries), so it cannot re-introduce a wrong-title match. TVDB posters top
out at 680x1000 for every title probed. A larger image therefore comes from the OMDb Poster API
for that title's IMDb id (up to 2000x3000, capped by IMDb's own file). Policy `prefer-large`
(default) takes it when it is at least 1000 px tall, even when it is a different poster than the
TVDB one; `--art-policy same-art` takes a bigger file only when it is the same artwork. The
manifest marks every changed title `artChanged: true`, and
`art-changed-before-after.jpg` shows the old and new poster side by side. The 13 shows stay at
680x1000, because IMDb's TV posters are smaller. The embedded poster inside each video is not
changed.

### `library.json` schema (version 1)

The UI adds only optional fields (`posterHi`, `color`, `rating`, `year`, episode `year`, `score`, `scoreSource`, `votes`, movie `rt`), so the version stays 1 and the
Shortcut, which ignores unknown fields, is unaffected (its test passes: 250 checks on the sample
library with the new fields added, 247 on a library built by this script).

```jsonc
{
  "version": 1,                       // must be 1
  "generated": "2026-08-12T00:53:21Z", // newest video mtime, UTC; also the art cache-buster
  "movies": [{
    "id": "m-up",                     // "m-" + slug of the title, unique across movies and shows
    "title": "Up",                    // folder name, "_ " -> ": ", trailing "_" -> ".", year removed
    "year": 2009,                     // from "(YYYY)" in the folder name, else the artwork manifest, else null
    "rating": "PG",                   // optional: US content rating; absent when unknown
    "score": 7.0, "scoreSource": "imdb", "votes": 47818,   // optional: 0 to 10, one decimal; scoreSource imdb | tvmaze
    "rt": 83,                         // optional (movies): Rotten Tomatoes percent
    "poster": "art/m-up.jpg?v=0123abcd", // relative to /data/, or null; ?v= is the first 8 hex of the file's sha256
    "posterHi": "art/hi/m-up.jpg?v=89abcdef", // optional: big poster, <= 1500 px tall, <= 250 KB; absent when the source is small
    "color": "#3a9bd6",               // optional: dominant colour of the poster, "#rrggbb"
    "files": [{
      "path": "Movies/Up/Up (1080p HD).mp4", // relative to the library root, no leading slash
      "durationMin": 97,              // whole minutes, at least 1
      "bitrateMbps": 3.2              // overall bitrate, 1 decimal
    }]
  }],
  "shows": [{
    "id": "s-bluey",                  // "s-" + slug
    "title": "Bluey",
    "year": 2018,                     // optional: first-air year
    "rating": "TV-G",                 // optional: US TV content rating
    "poster": "art/s-bluey.jpg?v=b01a575a", // or null
    "posterHi": "art/hi/s-bluey.jpg?v=01635fee", // optional, as for movies
    "color": "#7cc4d8",               // optional
    "seasons": [{
      "number": 1,                    // integer, or null for a non-numbered folder or loose files
      "name": "Season 1",             // "Specials" for season 0; the folder name for other folders; "Episodes" for loose files
      "episodes": [{
        "path": "TV Shows/Bluey/Season 1/Bluey - S01E02 - Hospital.mp4",
        "title": "Hospital",
        "episode": 2,                 // integer or null
        "year": 2018,                 // optional: the AIR year (see "Episode year")
        "episodeEnd": 3,              // optional: set on combined files such as "S02 E05-E06"
        "durationMin": 7,
        "still": "art/ep/s-bluey-s01e02.jpg?v=89abcdef", // optional: the episode's own picture, 640 px wide, <= 40 KB
        "bitrateMbps": 8.6
      }]
    }]
  }]
}
```

`build-site.py` rejects: a wrong `version`; a missing or empty `title`, `files`,
`seasons` or `episodes`; a duplicate `id`; a `path` that is absolute, contains `..`
or does not exist under the root; a negative or non-numeric duration or bitrate; a
`poster` that is not `art/<id>.jpg?v=<hash>`, whose `?v=` is not the file's sha256 prefix, is missing on disk, or is over 40 KB; a `posterHi` that is
not `art/hi/<id>.jpg?v=<hash>`, is missing or is over 300 KB; a `color` that is not `#rrggbb`; a `year` outside 1881 to 2199; an empty `rating`.

Sorting: titles ignore a leading "The", "A" or "An" (so "A Close Shave" sorts under C).
Seasons sort by number. Episodes sort by episode number, then by natural title order.

How an episode is read:

- Season: the `Season N` folder wins. Otherwise the `season_number` tag, then `SxxExx`
  in the file name.
- Episode number: the `episode_sort` tag, then `SxxExx` or a leading number
  (`01 Eternal Youth.m4v`) in the file name.
- Title: taken from the file name first (`Show - S01E02 - Title`, `Show S01E02 Title`,
  `S01 E02-E03 - Title`, `01 Title`), with a trailing quality tag such as
  `(480p - DVDRip)` removed. The `title` tag is the fallback. File names win because
  some combined-episode files carry the title of only one episode, or a stray `E06 -`
  prefix, in the tag.

## Playing in the browser

There is one way to play: in the page. Tapping an episode tile, a movie's Play button or a favourite show opens
the player, a full-screen overlay and a history route, `#/play/<percent-encoded file path>`, so Back, the browser
button and the iOS edge swipe close it (a reload or a shared link opens the title's page with the player on top).
The link is handled inside the tap, which is what lets iOS start the video with sound.

- **Video.** `<video controls playsinline autoplay>` with `src` the relative URL `/media/<each path segment
  encoded>` (nginx serves Range, so seeking works). The episode's still or the show's poster is shown over the
  video until it is really playing. If the browser refuses to autoplay, a big yellow Play button appears over
  the picture. If the file cannot play, "Oops, this one won't play here." appears; the screen is never blank.
- **Layout.** A 72 px close button top-left, the title and the episode code in big bold type next to it, the
  video filling the rest. Safe-area padding on all sides; works in landscape.
- **Close.** Pauses, removes `src` and calls `load()`, which releases the connection to the Pi.
- **Recorded.** When playback starts, the title goes into the profile's `recent:` entries (with the file as `p`); the position goes into `pos:` while it plays, and the file into `played:` when it is finished (v4.0).
  There is no auto-next and no resume position.
- **Limits.** Safari plays H.264 MP4/M4V with AAC; another codec will show the "Oops" line. The box is plain
  `http`, so do not rely on picture-in-picture or AirPlay behaving as they do on `https`. The Pi Zero W's
  Wi-Fi (about 29 Mbps in all, shared) is the bandwidth limit. No file in the catalog is above 12 Mbps (the
  highest is 11.1), so there is no "extra big" warning any more.
- **The Shortcut keeps its Infuse links.** It is a separate feature (`shortcuts/`), unchanged.

## Deep links and callbacks

A web app cannot register a URL scheme, and iOS opens an http link in Safari, not in the installed home-screen app. So
the contract is an http deep link into the player route, with x-callback-url style parameters that the page honours:

    http://<host>/#/play/<media-path>?<params>

- `<media-path>`: the path under the T7 root, percent-encoded as in `/media/<path>`: each segment encoded, slashes
  kept (a fully encoded path with `%2F` also works). **A `?` inside a path must be written `%3F`**, so the first `?`
  is always the start of the parameters. A path with `..` is refused.
- Parameters (parsed with `URLSearchParams` from the part after `?`):

  | name | meaning |
  |---|---|
  | `x-success` | URL-encoded URL; the page navigates to it when playback reaches `ended` |
  | `x-cancel` | URL-encoded URL; the page navigates to it when the player is closed with the close button or Back |
  | `x-error` | URL-encoded URL; on a media error the page navigates to it with `errorMessage=<text>` appended |
  | `t` | start offset in seconds (a non-negative number; text or junk is ignored) |
  | `autoplay` | `0` waits for the big Play button; anything else, or absent, tries to autoplay (default 1) |
  | `title` | display title (up to 120 characters) for a file that is not in the catalogue |

- **Safety:** a callback is followed only when its scheme is `shortcuts:` or its origin equals the page's origin. Any
  other target (`javascript:`, `data:`, another site, a relative URL, junk) is ignored silently: the player then
  behaves as if the parameter was absent (a media error shows the friendly message).
- A link opened in a fresh Safari tab starts the player directly. If autoplay is refused, the big Play button shows.
  With no callback, closing the player returns to the title's page (a file outside the catalogue returns to Home).
- Each callback fires once. `errorMessage` is one of: "Playback was stopped", "Network error", "The video could not
  be decoded", "This video format is not supported", "This video won't play".

Example 1, a movie, back to the Shortcut when it finishes or is closed (`name=Done` and `name=Closed` are shortcuts):

    http://192.168.68.54/#/play/Movies/Up/Up%20(1080p%20HD).mp4?x-success=shortcuts%3A%2F%2Fx-callback-url%2Frun-shortcut%3Fname%3DDone&x-cancel=shortcuts%3A%2F%2Fx-callback-url%2Frun-shortcut%3Fname%3DClosed

Example 2, resume an episode at 12 minutes, wait for the Play button, report errors to the Shortcut:

    http://192.168.68.54/#/play/TV%20Shows/Bluey/Season%201/Bluey%20-%20S01E04%20-%20Daddy%20Robot.mp4?t=720&autoplay=0&x-error=shortcuts%3A%2F%2Fx-callback-url%2Frun-shortcut%3Fname%3DOops

The parsing and the safety check are pure functions in `web/lib.js` (`parsePlayLink`, `safeCallback`, `withErrorMessage`)
with node tests.

## Deploy

`deploy.sh` already syncs the whole repo directory to `/opt/kidsmedia` with
`rsync -a --delete`, so `web/`, `tools/` and the nginx site file ride along. It now
also skips `reports/` and `.DS_Store`. Then:

```bash
./deploy.sh --provision        # installs the nginx site, enables it, drops the stock page, tests and reloads nginx
./deploy.sh --verify           # runs verify/check-all.sh, now with a "web ui" section
```

`provision.sh` phase 2b is idempotent and runs `nginx -t` before it reloads, so a
bad config never takes the running server down. `deploy.sh` refuses to run while the
overlay is on, so app changes follow the same disable-overlay, deploy, re-enable
routine as any other config change (see [operations.md](operations.md)). Rebuilding
the data does not: `.kidsmedia/` lives on the T7, so build into `/tmp/kidsmedia-web-build`
on the Mac, then copy `library.json` and `art/` into the T7's `.kidsmedia/` (or plug the T7 into
the Mac and pass `--out /Volumes/KidsMedia/.kidsmedia`).

nginx routes (`rootfs/etc/nginx/sites-available/kidsmedia`):

| URL | Serves | Caching |
|---|---|---|
| `/` | `/opt/kidsmedia/web` | revalidate every time |
| `/data/library.json` | `/srv/media/.kidsmedia/library.json` | `no-cache` |
| `/data/art/*` | `/srv/media/.kidsmedia/art/` | 30 days, immutable. Every poster url in `library.json` carries `?v=<first 8 hex of the file's sha256>`, so a changed picture gets a new url and an old copy in the browser cache is never reused. nginx ignores the query. |
| `/data/*` (anything else, such as `cache.json`) | 404 | |
| `/media/*` | `/srv/media/` | Range requests, 206 |
| `/vendor/magic/*` | the Magic runtime in `/opt/kidsmedia/web/vendor/magic/` | 1 year, immutable (every name carries its content hash); `MANIFEST.json` is `no-cache` |
| `/healthz` | `ok` | |
| any path with a dot-segment (`/.DS_Store`, `/media/.Spotlight-V100/...`) | 404 | |

Settings for the Zero W: `sendfile on`, `sendfile_max_chunk 512k` (so one movie
transfer cannot starve the single core), `tcp_nopush on`, `access_log off` (logs would
fill the overlay's RAM), gzip for JSON, JS, CSS, SVG and wasm only, `autoindex off`.

## Offline and hotspot behaviour

The app makes no external requests. There are no CDN fonts, scripts or images, and
the font stack is the system font. It loads the same way with or without internet,
including when the Pi is running as its own hotspot. If `library.json` cannot be
loaded the page says "Can't load the library. Is the drive plugged in?" with a Try
again button.

To save it to the iPad: Safari, Share, Add to Home Screen. It opens full screen with
the KidsMedia icon. Dark and light themes follow the device, and motion shrinks to
fades and the sounds go silent when the device asks for reduced motion (v5.1).

## Testing on the Mac

```bash
python3 -I tools/build-site.py /Volumes/KidsMedia --artwork /Volumes/Media/KidsMedia/artwork --out /tmp/km-data
python3 -I tools/dev-server.py --data /tmp/km-data --media /Volumes/KidsMedia --port 8099
# open http://127.0.0.1:8099/
```

`dev-server.py` maps `/`, `/data/` and `/media/` the way nginx does, with Range
support. The nginx site itself was also checked with a real nginx run from Homebrew
against the same files (paths substituted): `nginx -t` passes, `/`, `/healthz`,
`/data/library.json` (gzip, no-cache) and `/data/art/*` return 200, a Range request
returns 206, `/.DS_Store`, `/media/.DS_Store` and `/data/cache.json` return 404.

## Known limits

- **Wi-Fi is the bottleneck.** The Zero W moves about 29 Mbps in total, shared by everyone streaming. The
  highest bitrate in the catalog is 11.1 Mbps, so one stream should fit; two at once may stutter.
- **Browser codecs only.** The player plays what Safari plays (H.264 with AAC). Nothing else is offered.
- **No resume position, auto-next or accounts.** A watched check means playback started, nothing more.
- **Search matches titles (and years),** not episode titles or plots.
- **Rebuild is manual.** New media does not appear until you rerun `build-site.py`
  with the T7 on the Mac.


## Top bar, playback positions, the long-press menu and the big PLAY (v4.0)

- **Top bar.** The sort control and the search button are 80 px tall (`--sb`, was 72 to 88), 4 px from the viewport edges (v4.2; was 8) plus the
  notch (`--edgeL`, `--edgeR`: `env(safe-area-inset-left/right) + 4px`) and 10 px under the safe area (`--ctop`; 12 px looked far).
  The sort label is 30 px bold with a 32 px mode symbol, the menu rows 72 px with a 32 px symbol and a 30 px label; the Back button on the detail pages uses the
  same size and edges. The grid keeps its own margins (`--padx`: 24 px on a phone, 40 px on iPad).
- **Recents strip.** Tiles are 80 px tall (movie 53 x 80, TV 142 x 80). Placement is unchanged (`notchMode`): in the corner gap
  when 2 or more tiles fit there, otherwise its own row under the controls with the controls' 4 px side margins (the strip's
  margins cancel the page padding, so it lines up with the controls), 12 px below them and 12 px above the next section.
  Measured with the newest plays TV, TV, TV, movie, movie: iPhone 393 px and SE 320 px: own row, 2 tiles (the third is a TV tile
  that does not fit, and the order is never changed); iPad portrait: gap, 3 tiles; iPad landscape: gap, 5; iPhone landscape: gap, 4.
- **Playback bar (strip tiles only).** 12% of the tile height, 6 px in from the sides and the bottom, fully rounded, black track at
  85%, opaque white fill growing from the left (`--p`). The fraction is `t / d` of the tile's file, but a started file always
  shows at least 6% (`BAR_MIN`; 20 s of a 23 min episode is 1.5% and would be invisible). A finished file shows a full bar; a file
  with no position and no played mark shows none. It updates when the player closes. No bar anywhere else.
- **Playback positions.** `pos:<file path>` = `{ t, d }` (whole seconds; `docs/state-api.md`). The player writes it every 10 s of
  playing time (`posDue`), on pause, close, ended, `pagehide` and `visibilitychange` to hidden, through the same outbox as every
  other entry, so it syncs to the Pi. Started = `t >= 10`; finished = `t >= 0.95 * d` or `d - t <= 60`. Finishing writes
  `played:<path>` and sets `pos` to `{ t: 0, d }`. **The played mark is now written when a file is finished, not when it starts**
  (it was "playback started" before); older marks stay and count as finished. A play still puts the title at the head of the
  recents. Resume: a play link with `resume=1` (in-app only) starts at `max(0, t - 3)` when the file is unfinished; an explicit `t`
  from a deep link (#13) always wins; no `t` and no `resume` starts at 0. The seek is set on `loadedmetadata` and again on
  `canplay` if it did not stick (iOS can refuse a seek before the metadata).
- **Resume target** (`resumeTarget`, pure): a movie: its unfinished file, else its first file from 0. A show: the unfinished
  episode whose position was written last, at its `t`; else the episode after the one whose played mark is newest, from 0 (when
  that was the last episode, the first one not yet finished, else the first); else episode one.
- **Long-press menu.** Hold a strip tile 450 ms (same ring as before): the menu opens under the tile (above if there is room
  there, always 4 px inside the viewport; with the strip at the top of a very short screen it can overlap the tile), the page is
  dimmed 40% and does not scroll. Rows are 72 px, 26 px bold, 32 px icons, 24 px card, springy (no spring under reduced motion).
  Play = the resume target at its position; Restart = the file the tile shows from 0; Random (TV tiles only) = another
  episode, uniformly among the others, from 0. It stays open after release; it closes on a tap outside, a scroll attempt,
  Escape and after an action. Lifting the finger over an option chooses it (press, hold, slide). Focus moves into the menu;
  Shift+Enter on a focused tile opens it; the rows carry labels ('Play, continue at 4:27').
  A single tap still opens the info page.
- **Big PLAY.** On a show page, directly under the title, when some episode is unfinished: at least 88 px tall, 34 px bold
  'PLAY' with the sub-label 'S01E02 - Hospital - 4:24 in'; it plays the resume target at its position (the same as the menu's
  Play). With nothing unfinished it is not shown. On a movie page an unfinished movie replaces the Play button with the big PLAY
  ('Continue at 41:07') and a Restart button under it; otherwise the page is as before. Episode tiles resume at their position
  when unfinished and say 'Continue' in their text.
- **Tests.** `tests/lib.test.mjs`: thresholds, write rules, progress status and bar fraction, start offset, clock text, the resume
  target (movie unfinished and finished, two unfinished episodes, none unfinished, never played), menu options and placement,
  the strip placement at the new size.


## CSS stacking rules (v4.1)

Do these; each has its reason. Rules marked (test) are checked by `tests/lib.test.mjs` against `web/app.css`.

1. **Paint a ring INSIDE the element** (`box-shadow: inset 0 0 0 2px ...`) on anything that sits in a scroller. Why: a scroller clips
   to its padding box on both axes, so an outer ring or shadow is cut along the sides and top, leaving only the corner arcs
   (the v24 search rows). (test: `.hit`, `.snone`)
2. **Give a scroller padding equal to the largest thing its children paint outside themselves, and pull it back with the same
   negative margin** (or widen it by that amount). Why: the rows keep their alignment and the shadow fades out inside the scroller
   instead of against its edge. `.sresults`: 18 px at the sides, 12 at the top, 24 at the bottom (an 18 px blur with a 6 px
   offset); `.row`: 24 px at the sides, 14 at the top, 34 at the bottom (a 22 px blur with an 8 px offset), with
   `scroll-padding-inline` so snapping still lines the first card up with the grid. (test)
3. **No fade at the ends of a clipped list (v5.2, #33; was: end it with a mask fade).** The owner saw the mask at the foot of the
   search results as a fade before the footer and the one at the top as a blurred fade over the controls. There is no `mask-image` on
   a page or list now; a `mask-image` that is added needs the `-webkit-` spelling next to it. (test)
4. **Use a lighter fill, not `transform: scale()`, as the press state of a ringed element.** Why: a scaled 2 px ring is resampled and
   blurs. (`.hit:active`.) Elements that only have a shadow, and the 450 ms hold on a strip tile (a 1 px ring, momentary), keep the scale.
5. **Keep radii concentric: outer radius = inner radius + the padding between them.** `.hit` 28 = thumb 18 + 10; the sort menu 44 =
   item 36 + 8; the long-press menu 24 = row 16 + 8; the hold ring on a strip tile is the tile radius + 4 at `inset: -4px`. Why:
   unequal radii leave a gap that is thicker at the corner than on the sides.
6. **Put the media element's radius on the media element too** (`border-radius: inherit` on every `img` inside a rounded
   `overflow: hidden` box) and give the box `isolation: isolate`. Why: WebKit stops clipping a child to the parent's radius while
   the child's opacity (the fade-in) or the parent's transform animates.
7. **Do not put a coloured fill behind an opaque image at the same radius.** The fill is a `::before` inset 0.5 px with
   `z-index: var(--z-under)` inside the isolated box. Why: the antialiased clip edge lets the fill show as a hairline at rounded corners.
8. **Give a `backdrop-filter` surface its radius on the same element, its own stacking context (`isolation: isolate`), and always
   write `-webkit-backdrop-filter` first.** Why: the blur is clipped to that element's box; a radius on a parent flashes square corners. (test: prefix)
9. **Take every z-index from the token scale in `:root`** (`--z-strip`, `--z-controls`, `--z-menu`,
   `--z-player`, and the others next to them), never a literal number. Why: a literal in one rule silently reorders layers
   against a literal in another. (test)
10. **Give clamped text room for its descenders** (`padding-bottom: .16em` on the clamped box). Why: `overflow: hidden` cuts at the
    line box and a bold rounded `g` or `y` on the last line loses its tail.
11. **Apply a safe-area inset once.** The page margin `--padx` takes the larger of the left and right insets once; the top-bar
    buttons use `--edgeL` and `--edgeR` (inset + 4 px) once; the menus read the controls' own positions. Why: an inset added twice
    doubles the gap in landscape on a notch device, and an inset left out puts a control under the notch.
12. **Do not use an outer glow on a child of a clipping box.** Any highlight on an episode tile is an inset ring, because the tile
    clips (`overflow: hidden`, and `content-visibility: auto` implies paint containment on its cell). (The v4.0 "played episode"
    flash that used one is gone: show pages open at the top.)

**Pixel check (search rows).** `tools/check-ring.py` (`python3.14 -I`, Pillow) finds the rows in a screenshot and samples the
21 px band across each straight edge, reporting the share of samples that hold a ring. On the iPhone Simulator with the query
"bl": before the fix, left 0%, right 0% on both rows and top 0% on the first row (the clipped look); after, 100% on top, left,
right and bottom of both rows (iPad Simulator after: 100% on both). The captures and 3x crops of the corners (a poster, a favorite,
a strip tile, an episode tile, the footer pill, the sort control and its menu, the long-press menu) are `v41-*` in
`claudedocs/research/2026-12-08-web-ui-coverflow/screenshots/`.


## Landscape heads (v4.2 movie page and movie player, v4.3 show page)

One grid, one set of tokens (`:root` at the end of `web/app.css`): `--pw` (poster column, `clamp(130px, 33vw, 340px)`), `--pgap`
(`clamp(16px, 3vw, 32px)`), `--h1-2c` and `--meta-2c` (title and facts type), `--ptop` (the head starts level with the Back
button, 10 px under the safe area). The show head (`.showhead`) uses them at every
orientation; the movie head (`.moviehead`) uses them in landscape only. (The movie player page that used them, `.pinfo`, was removed in v4.8.)

- **Movie page, landscape.** The poster on the left (`--mpw`: `--pw`, but never taller than the room above the footer), the info
  column on the right at the poster's top edge: title with the heart at its end, facts line, score chips, the big PLAY and Restart
  for a half-watched movie (side by side on a phone on its side so both stay above the footer), then any further files. The page
  scrolls as a whole; the info column never scrolls on its own. Portrait is unchanged: `.moviehead` and `.movieinfo` are `display:
  contents` there, and the portrait captures are pixel-identical before and after (0 differing pixels on iPhone and iPad, a short
  and a long title; status bar excluded). Measured at 1180x820 / 1024x768 / 844x390 / 932x430: poster 340x510 / 338x507 / 187x280 /
  213x320 px, gap 32 / 31 / 25 / 28 px, info column 630 / 517 / 494 / 553 px (53 / 50 / 59 / 59 % of the width).
- **Movie player.** Removed in v4.8 (#29): the player page is now one row and the video for every title; see "The player page" below.
- **Show page, landscape (v4.3).** The poster is a thumbnail (`--pw` is `clamp(84px, 9.6vw, 116px)` here: 113x170 px on a 1180 px
  iPad, 84x126 on an 844 px phone; it was 340x510 and 279x418), level with the Back button and to its right. The right column is a
  wrapping row: the title (44 to 60 px) on its own line, then the facts and the score chip, then the big PLAY (one line: the episode
  and the time) beside the season buttons and the sort control. Episode tiles fully inside the screen without scrolling (Bluey,
  which has an unfinished episode), before to after: iPad 1180x820 0 to 3, iPad 1024x768 0 to 3, iPhone 844x390 0 to 0 (2 partly,
  the first starts at y 280 where the footer pill covers y 302 and below), iPhone 932x430 0 to 0 (2 partly). On a phone on its
  side (`max-height: 500px`) the tiles lie down, two across, still left and words right.
- **Movie page, smaller poster and inline score (v4.4, #26).** The score chips (star score, tomato) are no longer a row of their own:
  they end the facts line (year, runtime, rating) and wrap together with its last piece (`movieFacts` in `web/app.js`: the last fact
  and the chips share one nowrap piece). The poster comes from two tokens: `--mscale-l: .75` multiplies the landscape column `--mpw`
  and `--mscale-p: .85` the portrait height. Poster width before to after: iPhone portrait 227 to 193 px, iPad portrait 318 to 271,
  iPad landscape 340 to 255, iPhone landscape 187 to 140. The chips share the facts line on all four sizes (both titles). The big PLAY
  moved up on every size (iPhone portrait: bottom edge 763 to 692 px for Up, 931 to 860 for Star Wars Episode V, which is still just
  below an 852 px screen). Above the poster the portrait captures differ by at most 3 levels of brightness (the poster's glow).

## Detail titles use the width they have (v4.5, #27)

A title breaks only where it runs out of width. Removed: `text-wrap: balance` on the movie page and the movie player title (it leaves
line width unused); the 780 px cap on the movie page in portrait (iPad portrait: 700 to 754 px of title width); the compact 44 to 60 px
show title on tall landscape screens (now the full `--h1-2c`, 76 px on an iPad, the compact size stays on a phone on its side); the
episode player's shared row (the title sat beside the close button, 259 px wide on an iPhone, cut at 2 lines; in portrait it now has
its own full-width row, 345 px, and the line clamp is 3 where it remains). Measured (container width / widest line / lines), before to
after, iPhone 393x852 | iPad 834x1194 | iPad 1180x820 | iPhone 844x390:
- Movie page, Star Wars Episode V: 345/353/5 to 345/353/5 | 700/602/4 to 754/709/4 | 715/652/4 same | 541/495/3 to 541/493/3.
  The last line, "(Despecialized)" plus the heart, is 353 px in a 345 px line on the iPhone: the heart wraps with its word, so that line overflows
  by 8 px; I left it (the alternative is a heart alone on a line).
- Show page, Star Trek: The Animated Series: 199/157/4 same | 454/393/3 same | 857/516/2 to 857/832/2 (59 to 76 px) | 597/398/2 to 597/491/2 (same size).
  The narrow portrait column is the poster beside the title (the layout the owner asked for), not a cap.
- Movie player, Star Wars Episode V: no width change (642 to 754 px, the poster column); balance removed: iPad portrait widest line 600 to 749 px.
- Episode player, the longest episode title: 259/241/6 lines cut to 2 to 345/343/4 whole | 668/605/3 cut to 754/712/3 whole | 1014/937/2 same | 678/612/3 cut to 3 whole.
Short titles (Up, Bluey, Hospital) are one line at every size.

## The notch, a fixed sort control and more room under the controls (v4.6, #28)

- **The notch.** The recents sit in a tab attached to the top edge between the sort and search buttons: wider at the top, each end
  leaning in 22 px (`NOTCH_SLANT`) to a flat bottom with 26 px rounded corners (`NOTCH_RADIUS`). `app.js` computes the outline from the
  tab's real size (`notchPolygon` in `web/lib.js`, a clip-path polygon in px) and fits the tab to its content, left-aligned 6 px from
  the sort control. `.strip` is `rgba(0,0,0,.8)` with `backdrop-filter: blur(10px)` and the `-webkit-` spelling, its own stacking context
  (`isolation: isolate`), the blur and the clip on the same element (stacking rules 6 and 8). Inside, left to right: a Play button
  (a 64 px tap target, yellow disc, dark triangle) and the tiles, one per title, newest first (unchanged: tap opens the title,
  hold opens the menu). The room for tiles is the flat bottom minus 8 px padding either side and the Play button (`notchGeometry`).
  On an iPhone in portrait the tab is a full-width rounded row under the controls (as the fallback was), out of the page flow:
  `body[data-strip]` (`row`, `gap` or `none`, kept in `localStorage` per screen width) makes the page reserve its room from the first
  paint, so the first poster does not jump when the recents arrive.
- **Play** resumes tile 1 exactly as the long-press menu's Play does (`menuAction('play', ...)`): a movie resumes or starts, a show
  resumes its unfinished episode, else plays the next; `?resume=1` seeks to the saved position minus 3 s. Its label reads
  "Play Bluey, continue at 4:30".
- **Sort control size.** The label holds every mode's name in one grid cell and shows only the current one, so the control is as wide as
  its widest name (226.9 x 80 px with Score) whichever mode is chosen. Before: 195.9 / 206.8 / 226.9 px for A-Z / Year / Score.
- **Room under the controls.** The page content starts 24 px lower (`#home` padding), 32 px under the controls instead of 8; with the
  phone row it is 36 px under the row instead of 12.
- **Measured** (393x852 / 834x1194 / 1180x820 / 844x390): gap from the lowest control to the first poster 16 / 12 / 12 / 12 px before,
  40 / 36 / 36 / 36 after; the sort control box is identical for A-Z, Year and Score on all four; the notch is `rgba(0, 0, 0, 0.8)` with
  `blur(10px)`; tiles drawn 2 / 3 / 5 / 4 before, 2 / 2 / 5 / 2 after (the Play button and the slanted ends take room: the 834 px
  iPad portrait and the 844 px phone on its side lose a tile).
- **Test.** Play on the notch with a seeded `pos:` entry (Bluey, 270 s of 420): it opens `#/play/TV Shows/Bluey/Season 1/Bluey - S01E02 - Hospital.mp4?resume=1`,
  the same file the menu's Play opens, and the seek target is 267 s. Node tests cover the geometry, the polygon, and the CSS
  (background, both blur spellings, 64 px Play, the padding, the stacked label).

## Fullscreen playback and the one-row player page (v4.8, #29)

**Fullscreen by default.** Every start path (the Play button, a tile, Restart, Random, a resume link, a deep link) opens the same
player (`openPlayer`), which asks for fullscreen on the video element itself: `enterFullscreen(video)` tries `requestFullscreen`,
`webkitRequestFullscreen`, then the iOS native `webkitEnterFullscreen`, the first that does not throw (`fullscreenRoutes` in
`web/lib.js`); it asks inside the tap, again at `loadedmetadata` (the native iOS route throws before metadata), and the round Play
button asks inside its own tap. The video has the `playsinline` attribute on every device, so iOS never takes it to its own player. Leaving
fullscreen (the native Done button or the swipe) returns to the player page: it is the same video element, so the position is
unchanged, and the page does not ask again (it asks once per start, so it cannot trap anyone). Closing the player (X or Back) exits
fullscreen first.
- **What each Safari allows**, read from the simulators (iPhone 17 Pro and iPad Pro 11-inch M5, WebKit with the iOS 18 user agent):
  on both, `video.requestFullscreen`, `webkitRequestFullscreen` and `webkitEnterFullscreen` exist and `document.fullscreenEnabled` is
  true; the iPad reports a Mac user agent with 5 touch points; `playsinline` is honoured on both. iPhone Safari has no element
  fullscreen for anything but a video, which is why the video is the element asked. Fullscreen needs a user gesture, and a page
  driven from a script has none (the simulator run shows `fullscreen = false` after an autoplay open, as expected): **whether the
  tap itself enters fullscreen on a real iPad and iPhone is not tested here.** A start with no gesture (a Shortcut opening the link)
  shows the big Play button, whose tap asks again.
- **The player page** is a single row and the video: the close button (64 px), then `Show - Episode - S01E37` on one line
  (`.ptitle`, `white-space: nowrap`, 22 px on a phone to 40 px on a wide iPad, so the code and two 4-character names always fit beside the close button on a 375 px phone); the show and episode names shrink with an ellipsis
  in proportion to their length (never below 4 characters), the code is kept whole. The video fills the rest: its box is the grid
  cell (`.pstage`), absolute inside it, so it can never be wider or taller than the screen; the picture (still or poster) and the
  round Play sit on it until it plays. One layout in portrait and landscape; the rounded corners, the clip and `isolation: isolate`
  are on `.pstage`, the video inherits the radius (stacking rule 6).
- **No page scroll.** While the player is open `body.playing` is `position: fixed` with `top` set to minus the scroll position, so the
  document is exactly the screen tall; closing it removes the class and scrolls back to where the page was.
- **Removed from the player page, and where it went.** The movie player's poster, title block, facts line, score chip and big Play
  (`.pinfo`, v4.2) are gone: the movie page underneath already has them (poster, title with the heart, facts, score chips, PLAY and
  Restart), and the close button returns to it. The episode player's separate code line and 3-line title are replaced by the one
  line. The show page and the movie page are unchanged.
- **Measured** (before to after, 393x852 | 834x1194 | 1180x820 | 844x390; longest title in the library, 'Wile E. Coyote and Road Runner -
  Wile E. Coyote And Road Runner - (Ep. 22) - Adventures Of The Road Runner'): `document.documentElement.scrollHeight` 8577 / 9070 /
  6177 / 8039 before, 852 / 1194 / 820 / 390 after (each equal to the viewport height); video box 345x624 / 754x937 / 1100x689 /
  764x212 before, 345x758 / 754x1100 / 1100x726 / 764x296 after, all inside the screen; the title is one line (height 28 / 43 / 52 / 43 px for
  a 22 / 33 / 40 / 34 px font) at every size.

## Poster tiles and a notch that is always full width (v4.9, #30)

- **Poster tiles only.** Every recents tile, movie or TV show, is the vertical 2:3 poster thumbnail of the title (`imageOf(rec)` =
  `rec.poster`, the 300 px `art/<id>.jpg`), never an episode still and never a wide frame; `tileWidth` is `2h/3` for both kinds (53 px
  for the 80 px tall control row). One tile per show, tap = info page, hold = menu, playback bars: unchanged. Because the tiles are
  narrower, more fit (iPad landscape 5 to 10, iPad portrait 3 to 6).
- **Always there, always full width.** The notch is drawn for 0, 1 or any number of recents. In the gap between the sort and search
  buttons it is the whole gap (`left` = sort right + 6, `width` = the gap), edge to edge, tiles left-aligned after the Play button,
  the spare room is notch background. On iPhone portrait it is the full second row (`--edgeL` to `--edgeR`). Which of the two is a
  function of the controls alone (`notchMode`: the gap when its tile room holds 2 tiles), not of the number of recents, and the mode
  is kept per screen width (`body[data-strip]`, first guess `row` below 560 px), so the page reserves the same room from the first
  paint: the first poster is at the same y for 0, 1 and the maximum (238 px on iPhone portrait, 126 px elsewhere). With no recents the
  Play button stays at the left end, dimmed (`disabled`, "Play, nothing played yet").
- **Rounded corners, no artifacts.** The gap notch is a clip-path polygon (`notchPolygon`): the two top corners where the slanted ends
  meet the top edge are rounded (12 px, `NOTCH_TOP_RADIUS`), the two bottom corners 26 px (`NOTCH_RADIUS`); the row is `border-radius:
  28px` on all four. The Play disc had an outer shadow, which the notch's clip would cut (rule 12); it is now an inset ring.
  Blur, clip and `isolation: isolate` stay on the one element (rule 8).
- **Measured** (iPhone 393x852 | iPad 834x1194 | iPad 1180x820 | iPhone 844x390; 0, 1 and the maximum recents of the 10 set):
  notch box 385x96 at (4,102) | 507x98 at (236.9,0) | 853x98 | 517x98, identical for 0, 1 and 10 on each; tiles drawn at 10 recents
  4 | 6 | 10 | 6 (0 and 1 for the other two states); background `rgba(0, 0, 0, 0.8)`, `blur(10px)`; computed `border-top-left-radius`
  28 px on the row (the gap notch's corners are in the polygon: 12 and 26 px); every tile 0.667 wide to tall; tile images
  `/data/art/<show-id>.jpg?v=...` (for example `s-bluey.jpg`), none under `art/ep/`; no console errors. Screenshots `v50-*-0|1|max.jpg`
  in the research folder (twelve: four sizes by three states).

## The footer toggle: overlapping ovals and the header inset (v5.0, #31)

- **Overlapping ovals.** Before, the two buttons were equal halves (`flex: 1`) with a 6 px gap, so with neither selected the space
  between the labels was 4 times the TV oval's end padding and 1.7 times the Movies one. Now each button is its label plus `--tp` of
  padding on both sides (`.toggle button { padding: 0 var(--tp) }`), the second overlaps the first by half of it (`margin-left:
  calc(-.5 * var(--tp))`, `TAB_OVERLAP = 0.5` in `web/lib.js`), and the selected one is painted and hit on top (`--z-pressed`). The
  label-to-label space is `1.5 p` and the neighbouring label stands `0.5 p` clear of a selected oval. `--tp` is measured in `app.js`
  (`fitTabs`, on resize and when fonts are ready) so the two ovals fill the pill exactly: `tabPad(inner, l1, l2) = (inner - l1 - l2) /
  3.5`, clamped to 22 to 64 px (CSS default 24 px before the first measure). The labels are wrapped in `.lbl` spans for that.
- **Why 1.5 and not 1.0.** The request was a label-to-label space equal to the padding at the outer end of a selected oval. That is
  `TAB_OVERLAP = 1` (the ovals overlap by a whole padding); at that value the neighbouring label touches the selected oval (0 px
  clear; seen in the simulator at 1180x820 and 844x390), so the constant is 0.5 and the space reads 1.5 times the padding, down
  from 4 and 1.7. It is one constant (and the matching `calc(-.5 ...)` in the CSS) if the exact 1.0 is wanted.
- **Hit areas.** A tap in the label-to-label space goes to the selected oval, or to Movies when neither is selected; every label is
  hit by its own button (checked with `elementFromPoint` on an iPhone frame).
- **Measured** (label to its own oval end, px: TV outer / TV inner / Movies inner / Movies outer, then the TV-label to Movies-label
  space and how far the neighbouring label is from a selected oval; identical for neither, TV and Movies selected, because selection
  moves nothing), iPhone 393x852 | iPad 834x1194 | iPad 1180x820 | iPhone 844x390. Before: 11.2 / 11.2 / 26.2 / 26.2, space 43.4 |
  28.2 / 28.2 / 57.6 / 57.6, 91.8 | 26.1 / 26.1 / 55.9 / 55.9, 88 | 26.9 / 26.9 / 56.6 / 56.6, 89.5. After: all four distances equal
  (34.5 | 50.8 | 48.6 | 49.4), space 51.8 | 76.2 | 72.9 | 74.2 (1.5 times), clearance 17.3 | 25.4 | 24.3 | 24.8.
- **Footer edges.** `.dock` padding is the header's inset (`--edgeL` and `--edgeR`: 4 px plus the safe area), no longer the page
  margin `--padx` that the poster grid uses. iPhone portrait: the pill went from 24 px to 4 px from each edge, exactly the sort
  button's left inset and the search button's right inset, and no longer in line with the poster grid (24 px). iPad portrait, iPad
  landscape and the phone on its side: unchanged, the pill is still capped at 680 px and centred (77 | 250 | 82 px from the edges, the
  grid at 40), so it already did not line up with the grid and its edges are not the header's; chosen because a 826 px pill with 96 px
  buttons on an iPad portrait screen (or a full-width one in landscape) is far larger than the thing it holds. On a real iPhone in
  landscape the grid margin includes the notch inset and the pill is 17 px outside it (not tested with real insets; the simulator
  frames have none). Taps, selection and the safe-area padding at the bottom are unchanged.

## Sounds and half-speed motion (v5.1, #32)

Owner, 2026-12-09, after the proof page: "they all seem fine. dont spin the magnifyinv glass. slow all animations 0.5x". The spec and
the proof page are in `claudedocs/research/2026-12-09-ui-sounds-and-motion/` (`motion/motion-spec.md` section 7 is the record).

- **Sound effects.** Eighteen clips (`web/audio/sfx/*.m4a`, mono AAC, 91,679 bytes in all, loudness-matched to -20 LUFS; the picks and
  their sources are `sounds/events.json`, committed in `b8f58d5`). `web/sfx.js` owns the audio: the bytes are fetched at start, and the
  first touch (`pointerdown`, `touchend` or `keydown`) creates the Web Audio context, resumes it, plays a silent tick (what iOS wants
  inside the gesture) and decodes them. `sfx(event)` then plays one buffer through a gain node. What plays is pure logic in `web/lib.js`
  (`SFX_FILES`, `sfxGain`, `sfxAllowed`, `sfxDue`, tested): gain 0.5 for `search-key` and `recents-tap`, 1 for the other sixteen, times
  the volume pref; the same event twice inside 120 ms (30 ms for `search-key`) is dropped; nothing plays while the page is hidden, before
  the first touch or before a clip has decoded (no queue). Under `prefers-reduced-motion` all sound is off, so nothing sounds without
  its motion.
- **The ringer switch and the off switch.** Web Audio output on iOS follows the ringer switch, so a muted device is silent; Safari's
  `navigator.audioSession.type = 'ambient'` is also set where it exists, so a clip never takes the audio focus from a playing video.
  A second small button under the spoken-hint switch (shown with it, while the search bar is open and empty) cycles loud, quiet and
  off: `sfx` (false = off) and `sfxVol` (1 or 0.5) in the profile's `pref:ui`, so it follows the child's device through the Pi.
- **Served path.** The Pi serves `/audio/sfx/<name>.m4a` (nginx `root /opt/kidsmedia/web`): read-only GETs on 2026-12-09 returned 200
  for all 18 with the local byte sizes; `/sfx/...` is 404. There is no service worker (only `manifest.webmanifest`), so the clips are
  held by the HTTP cache alone, and `location /` sends `Cache-Control: no-cache`, which makes the browser revalidate each clip with a
  tiny conditional request once per load. A long `immutable` cache header for `/audio/sfx/` in the nginx file would remove those 18
  requests; that file is not part of this change.
- **Start-up is failure-safe (black-screen fix, 2026-12-09).** The owner's device showed only black after v5.1 was deployed; the simulator
  never reproduced it (details and evidence: `claudedocs/research/2026-12-09-black-screen/README.md`). Four rules now hold, each with a
  test in `tests/lib.test.mjs` ("black screen: ..."): (1) one build id, `5.47.0`, is written in `index.html` (`app.css?b=`, `app.js?b=`, the
  watchdog's `B`), `app.js` (`lib.js?b=`, `sfx.js?b=`) and `sfx.js` (`lib.js?b=`); a browser that holds an old `lib.js` under another url
  can never pair it with a new `app.js`. **Change the id in all six places when a web file changes in a way an older copy of another file
  would break (a new export, a new element id); the test fails if they differ.** (2) Sound is optional: `app.js` loads `sfx.js` with a
  dynamic `import()` after the page works, and `sfx()` swallows every error, so a missing or broken `sfx.js` means silence, never a dead app.
  (3) A classic inline script in `index.html` (the boot watchdog) waits for `window.__kmBoot`, which `app.js` sets as soon as its imports
  link. On a script load error, a link error ("Importing binding name ... is not found") or 12 s without the flag, it re-fetches every file
  with `cache: 'reload'` and reloads once (remembered 5 minutes in `sessionStorage`; with no storage it never reloads, so it cannot loop);
  if that fails too it shows the page's own "The shows are asleep" panel with Try again. `boot()` has a `.catch` that does the same.
  (4) CSS: `html` has an inline `#1b1140` background before the stylesheet, nothing that holds the page starts at `opacity: 0`, every
  entrance keyframe fills `backwards` only, `linear()` and `animation-timeline` sit inside `@supports`, and each `color-mix()` background
  has a plain background declaration right before it.
- **Where each event plays** (in `web/app.js`): a poster, a sort label or a small switch on `click` (the release, so a swipe that starts
  on a poster stays silent): `tap-poster`; a recents tile held 200 ms: `long-press-start`; the long-press menu opening:
  `long-press-menu-open`; a menu choice: `menu-choose`; a heart: `favorite-on` or `favorite-off`; the sort arrow, a sort choice, a season
  pill: `sort-change`; the search bar: `search-open`, `search-close`, `search-key` on each input, `error` once when a query finds nothing;
  a footer tab: `footer-toggle`; going into a movie or show: `page-forward`, then `item-opened` 280 ms x the `--spd` the hero sees later (the hero's first
  peak); any step back: `page-back`; the player opening: `play-pressed`; entering or leaving fullscreen: `fullscreen-enter`; a playback
  error: `error`; a recents tile tap: `recents-tap`.
- **Half speed is a per-object multiplier (#94).** `--spd: 2` on `:root` is the one speed multiplier (2 = half speed). Every duration token (`--dur-*`, `--stagger*`) holds the real time at speed 1, and a motion multiplies it where it runs, as `transition: transform calc(var(--dur-release) * var(--spd)) ...`. No token holds `--spd` (a `var()` inside a custom property is substituted where the property is declared, so a child's own `--spd` would never reach it), so `--spd` set on one element changes that element and its children: `.card.x { --spd: 3 }` slows that card's motion, `.card.x { --spd: 1 }` runs it at normal speed, and `:root { --spd: 1 }` changes the page. Real time, never multiplied: the delays that gate when a motion starts after a tap (the page title's 90 ms, the sort rows' 60 ms, the search field's 220 ms), the hold (`--hold` = `LONGPRESS_MS`; the ring is tied to it), the toggle pop delay, every `wait()` timer, and the opacity-only fades (`--dur-fade`, `--dur-fast`, `--dur-fade-slow`, `--dur-swap`), so a thing is visible and tappable at once while its bounce plays slowly. The stagger step between siblings multiplies. In `app.js`, `wait(ms, fn)` is real time and `waitMotion(baseMs, fn, el)` waits for a point inside a scaled motion (the hero sound at 280 ms, the class clean-ups after a burst, the menu close, the refresh spin): it reads the multiplier from `el` with `getComputedStyle`, uncached, so a harness that sets `--spd` at run time still works. The motion kit is the last block of `web/app.css`; every use is classed in `claudedocs/research/2026-12-10-simplify-redteam/motion-classes.md`. Reduced motion is
  one switch, `--mv: 0` with `--spd: 1`: entrances become fades and presses dim; the old global `transition-duration: .01s` block that
  defeated every rule is deleted (the hold ring is exempt, it is progress, not decoration).
- **No magnifier motion.** The search button's icon has no transform, transition or animation in any state; the bounce is on the X pop and
  the bar's width.
- **JS hooks** (class toggles only): `pop-on` / `pop-off` on the heart, `closing` and `picked` on the long-press card (removed after
  240 ms x `--spd`), `fired` for 480 ms x `--spd`, `enter` and `--i` on the first 12 posters (a scope change and the first render only),
  `--i` on the first 12 episode tiles and the notch tiles, `fresh` on the results only when the list goes from empty to filled,
  `data-arrive` on the page (the hero's direction, set when the page is built), `arrive` on the strip (first draw and the return to Home,
  never on resize), `settle` on the player stage on `fullscreenchange`. No transform, filter, opacity or will-change is on `#home`, `.page`, `.player` or `.pstage`'s
  ancestors (the fixed notch, back button and the video need that); a test reads the rules.
- **Measured** (iOS Simulator, Safari 26.5, computed styles): `--spd` 2, `--hold` 450 ms; press release 0.76 s; search open 1.28 s,
  close 1.16 s; long-press menu 1.04 s (items 0.96 s, 0.12 s apart); heart 1.28 s; hero 1.28 s; hold ring 0.45 s; magnifier
  `transform: none`, `animation-name: none`; all 18 clips fetch (91,679 bytes) and decode; no console errors on home, search, movie
  and back. The player page still has `scrollHeight` equal to the viewport at 393x852, 834x1194, 1180x820 and 844x390 with the video
  inside, and the notch is the same size and place as before (385 px at 393 wide, 507 | 853 | 517 at the other three) with 0 recents.
- **Not tested:** real touch, the iOS ringer switch (the Simulator has none), Web Audio output on a real iPad or iPhone, frame rate, and
  the `linear()` springs on iOS before 17.2 (the `cubic-bezier` fallbacks are in the CSS).

## Animations start once (5.1.2, #32 follow-up)

The owner on a real device: "animations seem to start stop and repeat on button press/menu change". At half speed every animation is on
screen twice as long, so anything that restarted showed. The cause, in every case, was a node being rebuilt or re-inserted, or an
animation name changing on a standing node: both restart a CSS animation. Evidence and the full list: `claudedocs/research/2026-12-09-motion-restarts/`
(`probe-animations.js` logs `animationstart` / `animationcancel` / `transitionrun` / `transitioncancel` per interaction in the Simulator).

- **Rules now.** (1) A list is touched only when its content or order changes: `setChildren()` in `web/app.js` (pure test: `sameSequence`
  in `web/lib.js`) is used for the poster grid, the Favorites row, the search results and the episode list. (2) Nodes that carry an
  entrance or a fade are kept, not rebuilt: favourites (`favNodes`), search rows (`hitRows`), the "nothing found" row, the season buttons
  (only `aria-pressed` changes), the sort label (rebuilt only when the mode changes). (3) An entrance animation is under a class that JS
  adds when a node is newly inserted (`.enter` on the first 12 posters and on newly listed episode tiles, `.arrive` on the strip, `.in`
  on the player stage) and drops when it ends. (4) No animation name is switched on a standing node: the hero's direction is
  `data-arrive` on the page, set with the page (it replaced the body attribute that was deleted 1.8 s later and replayed the hero), and
  the player stage's settle is its own class that wins over the entrance, which is gone by then. (5) `burst()` keeps one removal timer per
  element and class, and the class outlives its animation by 80 ms.
- **Also.** The recents ring fades in 150 ms into the hold (`--hold / 3`, fade `--hold / 6`), so a plain tap does not flash it; it still
  fills over all 450 ms. A hold clears the strip's `arrive` class. One fullscreen change settles the stage once. The progress wipe runs
  only inside the strip's arrival (1.8 s at half speed; the class now lasts 2.0 s).
- **Measured** (Simulator, 393x852; starts, then cancels, before to after): back to Home 15 to 11 starts, redraw on `pageshow` 6 to 0, season
  pills 38 to 26, show-page sort 36 to 11, direction arrow 2 to 1, player close 2 to 0 (the hero no longer replays), footer toggle 9
  cancels to 2. No console errors in 14 runs. Not reproduced: a real press (`:active`) cannot be driven by synthetic events.
- **Build id** was `5.1.2` in the six places (v5.2: `5.2.0`); change it again with any web file whose older copy would break the new one.

## Modal search, no fades, a red close button, the footer inset on phones (5.2.0, #33)

Owner, 2026-12-09, on build 5.1.2: "the blurred fade-in effect used at top of viewport conflicts with various design elements. also when
scrolling search results, there is a fade out before the tv shows/movies view. undo this ... search becomes modal ... remove green indicator
... on medium-small vertical screens the tv shows / movies toggle should end midway between viewport edge and page margin", then "the search
bar (x) button should have red background and bolder 800 weight, larger white x. very very obvious affordance".

- **Fades removed.** The only `mask-image` in the app was on `.sresults` (transparent at both ends); it is deleted with its `--fade` variable.
  No other top scrim, mask or gradient band exists on the home, show or movie page. The notch (`#strip`, 80% black, 10 px blur, from #28) and the
  footer pill (`#tabs`) are the only `backdrop-filter` elements left on the home page; the Back button has one on the detail pages. They are controls, not fades.
- **Modal search.** `#sscrim` is one fixed, body-level layer (`.sscrim`, `z-index: var(--z-scrim)`, 25): above the footer (`--z-dock` 18),
  the notch (`--z-strip` 20) and the grid; below the results (`--z-results` 29) and the bar (`--z-controls` 30). Open (`body[data-search="open"]`):
  `backdrop-filter: blur(14px)` and a 60% dark dim, `pointer-events: auto`, `visibility: visible`. Closed: `visibility: hidden`, blur 0. The blur
  and dim transition; the layer's opacity is never animated (iOS drops a blur whose element fades). A tap on it closes search, as before. `app.js`
  also sets `#dock.inert` while search is open, so the footer takes no focus either. The layer is not inside any page container and nothing under it has a transform.
- **Footer inset on portrait phones.** `@media (orientation: portrait) and (max-width: 744px)`: `.dock` padding left and right are `--padx / 2`
  (12 px at 24 px `--padx`). 744 px is the iPad mini portrait width, so every iPhone and the smallest iPad in portrait follow it; wider portrait screens
  (iPad 11 inch, 834 px) and all landscape screens keep the 4 px header inset and the 680 px cap from #31, because there the pill is centred and
  capped and its edges are nowhere near the poster edge.
- **Close button.** `#sx` is a 68 px round disc, solid `--red` `#d62828` (white on it is 5.01:1, WCAG AA; `--coral` `#ff6b6b` is 2.78:1 and fails), with a 44 px icon
  box and a white X drawn 22 px across with a 4.4 unit (about 8 px) round-capped stroke. Before: 64 px grey disc, 30.7 px icon box, X 15 px across, stroke about 4 px.
  The press squash and spring pop and the close sound are unchanged; no spin.
- **Build id** is `5.2.0` in the six places.

## Balance, detail posters, AirPlay, one movie row, pull to refresh (5.3.0, #34 and #36)

Owner, 2026-12-09, on 5.2.0 (verbatim in issue #34 and #36): a larger, optically centred search icon; a larger, further-left play triangle in the app icon; the detail poster
extending further left and down with the Back button on top of it; a sort control that shows only the current option's icon and the arrow, with the current option listed in the
pop-out; a heart and an AirPlay button on the episode cards and an AirPlay button beside the movie Play; a pull-down refresh; and one row for Play, Restart and AirPlay.

- **Search glyph.** 54 px box (the ink is 45 px of the 80 px button; it was 26 px), the viewBox shifted to `1.1 1.5 24 24` so the lens (the heavy end) sits up and left without a CSS transform
  (the magnifier still never moves). Ink centroid offset from the button centre, measured on the element's own screenshot (`claudedocs/research/2026-12-09-balance-and-pull/ink.py`): before
  (-0.16, +0.63) px, after (-2.20, -3.08) px (iPhone, 3x) and (-2.16, -3.09) px (iPad, 2x), the same closed and open. The geometric centroid of the stock glyph is already near the box centre,
  so the up-left offset is a deliberate optical correction, not a measurement of imbalance.
- **App icon.** `tools/make-icon.py`: the triangle is 1.3 times larger (190x222 to 248x290 px on the 512 icon) and placed by its centroid, 0.8 of 32 units left of centre. Centroid offset on the 512 icon: +9.6 px
  (right) before, -13.1 px after; maskable +6.1 before, -8.4 after (its triangle is asserted inside the 40 percent radius safe zone). Same bytes on a rerun. `favicon.svg` matches. The manifest icon urls
  and the two `<link>` icons carry `?v=5.3`, so iOS fetches them again; an installed home-screen icon is only replaced by deleting and re-adding the app.
- **Detail posters.** `#movie` and `#show` start at `--ptop` (the Back button no longer pushes them down); the head leaves `.page`'s margin with `margin-left: calc(var(--edgeL) - var(--lead))`, so the poster starts 4 px
  from the screen edge (no transform on any container). Sizes and positions are in `poster-and-row-rects.json` (393x852: movie 193x290 at (100,108) became 284x426 at (55,10); show 130x195 at (24,108)
  became 157x236 at (4,10); iPad landscape: movie 255x383 at (98,10) became 519x779 at (4,10)). The Back button is nearly solid with a 3 px white ring (`z-index: var(--z-back)`, 80 px target) and sits over the poster.
  The show title column starts under the search button in portrait (`.showinfo` padding-top) and stops short of it in landscape.
- **Sort control.** Closed: two 80 px cells, the mode icon and the arrow, 163x80 for every mode; both glyphs are 40 px boxes with stroke 3.6; ink boxes 28 to 35 px (icons) and 29 px (arrow), each centred
  in its cell within 1 px. The pop-out lists every mode with its icon and name; the current one is a dark filled pill with a ring and a tick (`aria-checked`). The show page's inline control is 72 px (64 px on a phone on its side).
  Resolving the owner's sketch "(1)(2)(3)(4)(book A-Z | ^)": the closed control is the icon and the arrow; the names are in the pop-out.
- **Movie row (#36).** `.mrow`: Play (grows, `--sun`, the same yellow as the show page's resume button), Restart and AirPlay on one non-wrapping row, all at least 88 px tall (`clamp(88px, 12vw, 120px)`). Under 700 px and in landscape
  Restart and AirPlay are icon only (aria-labels carry the words); portrait from 700 px they carry a label. Restart keeps its slot with no progress (dimmed, no href). Row boxes (one top for all three) are in the json.
- **Episode cards.** A heart (the SHOW's favourite: favourites are per show; every heart of that show updates) and an AirPlay button, 56 px each, lower right, beside the play link rather than inside it, so a tap never plays.
- **AirPlay.** WebKit only offers `webkitShowPlaybackTargetPicker()` on a real `<video>`, inside a tap. One hidden video (`.airv`, created at start so `webkitplaybacktargetavailabilitychanged` is heard) is pointed at the tapped file and the picker opens in the same tap;
  when a TV is chosen it starts at the saved place. No API: the buttons are hidden. WebKit reports no target: they are disabled. Proven in the Simulator: the API exists, the buttons render and tapping them does not navigate.
  Not provable without a real AirPlay target on a real device: the picker listing, the cast itself, the "casting" state.
- **Pull to refresh.** `initPull()` in `web/app.js`; maths in `web/lib.js` (`pullReady`, `pullFrame`, `pullAxis`, `pullMayStart`). Home view only, scroll 0, one finger, not from the notch, sort control, footer, search bar, results or a
  button, nothing open, no long press. The first 10 px decide the direction (sideways or up ends it); the finger must go 150 px (`PULL_FIRE`); the indicator stays where it is and its opacity follows the pull (`pullFrame`: nothing for the first 24 px, full at the threshold) on one fixed disc
  (`#ptr`, `--z-ptr`), not on `#home`. Release past the line: `window.__kmRefresh()` (index.html: the boot watchdog's re-fetch with `cache: 'reload'`, then `location.reload()`); release short of it springs back. The touchmove
  listener is non-passive only while a pull is tracked. Simulator, synthetic touches: a 200 px pull fires once, a 90 px pull and a pull from the sort control, with two fingers, or after scrolling do not. Only a real finger can show the feel and the interplay with iOS's own bounce.

## No speaker or music buttons, the grown-ups sheet, and the open search ring (5.3.1, #40 and #41)

- **#40.** The spoken-hint button (`#voiceBtn`) and the sound button (`#sfxBtn`) under the red X are gone: elements, styles, `prefsHidden`, `paintSfx`, `paintVoice` and their handlers. The open search bar is the field and the X. Defaults for a
  fresh profile are unchanged (sounds loud, spoken prompt on); any `sfx`, `sfxVol` or `voicePrompt` member of `pref:ui` a device already stored is still read, so a device with sound off stays off.
- **How a grown-up opens the sheet.** Type or bookmark `<address of the box>/#grownups` (for example `http://192.168.68.54/#grownups`). Nothing in the page links to it. It is a modal over a blur layer (`.gu`, `--z-grown` 80, above menus, below the player) with
  big controls: Sounds (Loud, Quiet, Off), Spoken prompt (On, Off), Wobble (Off, Tilt, Tilt and shake: disabled with the note "Needs https" until #38 wires it), the build id and the device name the state service gave this device (`guest` until it answers).
  Close (or Escape) removes the hash and leaves the page as it was. The sound and spoken-prompt choices are written to the same `pref:ui` members the removed buttons wrote and sync like them.
- **#41, root cause.** The open bar was 4 px from each screen edge (`--edgeL`, `--edgeR`, `app.css` `.sbar[data-open="true"]` width) while its ring was a 5 px `box-shadow` (the focus rule), and a `box-shadow` paints outside the box, so the ring's outer edge was at -1 px on both sides at rest;
  at 393 wide the width spring's 1.5% overshoot moved the bar to -0.6 px and the ring to -5.6 px. Fix: the open bar sits `--sring + --sgap` (5 + 6 px, plus the notch inset) in from each edge, `right` springs with the width, the results list uses the same edges (`--sinL`, `--sinR`),
  and the ring is gold (`--sun`, #ffd23f) when open, focused or typing. Measured (`ring-measurements.json`): outer ring edge to screen edge -1 px before, +6 px after at 393, 834, 1180 and 844 wide; at 393 the spring's worst case is +1.6 px; `scrollWidth` equals the viewport width.
  Contrast: gold on the page behind the blur (#1b1140) 12.1:1, on the dimmed purple 9.9:1, on the white field 1.4:1 (the ring is read against the dark behind it). The caret is the same hue darkened (#9a6f00, 4.5:1 on white) because gold on white cannot be seen.

## The notch is one black shape with scoops, and the theme colour is black (5.4.0, #35)

- **Shape.** The notch (`#strip`, `.strip`) is solid `#000` (no blur: a blurred, clipped layer is what produced edge artifacts) and one element with ONE `clip-path: path()` built by `notchPath` (`web/lib.js`) from the real rects of the sort control and the search button. It is a
  black band along the whole top edge plus the body between the buttons, 40 px lower than the controls (`NOTCH_EXTRA`). Each side of the body sweeps out into the band along a concave arc concentric with the neighbouring button's round end, radius = the button radius plus an even gap
  (`NOTCH_OUT`, 6 px), so the black wraps round each button. No rounded corner at the top: the band starts square at both screen corners. The two bottom corners are rounded (`NOTCH_RADIUS`, 26 px). There is one subpath, so there is no seam to show at 1x, 2x or 3x (`tests/lib.test.mjs`, `notch path (#35)`).
- **Measured on the 834 px iPad (Simulator):** the body is 130 px tall (it was 98), its tiles 112 px (they were 80), the scoop radius is 46 px against the button radius 40 px (gap 6 px), the arc centres are the buttons' own circle centres (127 px and 791 px).
- **Phone portrait.** The notch stays the full-width rounded row under the controls (its tiles keep the control height); the black band along the top is a real fixed element, `#topband` (`.topband`), at least 20 px and as tall as the safe area plus the gap above the buttons. It must be a real element: a `::after` and a 4 px element were not used by iOS 26 to colour its top bar in the Simulator, a 16 px element was (measured).
- **Who supplies which colour.** Top edge of Safari and the status bar (iOS 26 samples the fixed element at the top of the page): the notch (iPad, gap mode) or `#topband` (phone, row mode), both `#000`, on Home. On the other views there is no black element at the top and the page purple shows. `<meta name="theme-color">` is `#000000`, the manifest `theme_color` is `#000000`;
  the manifest `background_color` and the page background stay purple `#1b1140` (the splash and the page). `apple-mobile-web-app-status-bar-style` stays `black-translucent` (the page draws under the status bar, so the safe-area layout is unchanged), and in a home-screen app the black comes from the band. The bottom toolbar of Safari tints from the page background at the bottom edge, which is the purple page (the footer pill is a floating pill over it), not the notch.
- **Motion** (`motion.css`, rows 31, 31b, 31c): the shape drops in over 1100 ms x `--spd`, lands at 34% stretched 10% (`scaleY`, top anchored), rebounds four times with falling amplitude, then the Play button and tiles drop in one at a time; leaving Home it hangs 7% lower for a beat and pulls up and out fast (`.leaving`, ends hidden). Only transform and opacity (plus the discrete `visibility` at the end of the out), durations all through `--spd`, `--mv: 0` is a plain fade, and each animation starts once (the Simulator counted one `notch-drop` and five `drop-in` starts).
- **Shake sound pool (#38 part).** `SHAKE_POOL` (17 clips in `web/audio/sfx/shake/`) and the pure `shakePick(pool, last, rand)` are in `lib.js`; `sfx.js` loads the pool lazily once the first touch has unlocked the audio context and plays one clip with `playShake()`. The wiring to the shake detector is the #38 commit.

## Child-proof touch (5.6.0, #37)

Owner, 2026-12-09: assume multitouch, prevent unintended zooming, and anticipate the swipes and long presses young children make. Every decision is a pure, tested function in `web/lib.js`; `initGuard()` in `web/app.js` (called first in `boot`) only listens.
**A web page cannot stop the system gestures** (the home-bar swipe, the app switcher, Control Centre, the notification shade). **Guided Access** (Settings, Accessibility, Guided Access, triple-click the side or home button) is the real mitigation: it locks the device to this app and can turn touch off for the edges. This layer removes everything a page can.

| Hazard | What the page does | Where |
|---|---|---|
| Pinch zoom, double-tap zoom | viewport `minimum-scale=1, maximum-scale=1, user-scalable=no` (iOS 10 and later ignores `user-scalable=no` for pinch, so it is not relied on); `touch-action: pan-x pan-y` on every element (the old `manipulation` allowed a pinch, so it is gone); `gesturestart`, `gesturechange` and `gestureend` are cancelled (there is no `touchmove` listener, so two fingers or a palm never stop the page scrolling; the pinch itself stays blocked by `touch-action` and the viewport meta) | `index.html`, `app.css`, `initGuard` |
| A pinch that still got through | `visualViewport.scale` above 1.02 with all fingers up swaps the viewport meta to `VIEWPORT_NUDGE` and back after 120 ms, which makes iOS re-lay out at scale 1 | `isZoomed`, `initGuard` |
| Keyboard zoom into a field | the search field is at least 32 px (iOS zooms into anything under 16 px) | `app.css`, test |
| Long press: callout, link preview, text loupe, image drag | `-webkit-touch-callout: none`, `user-select: none`, `-webkit-user-drag: none` on every element (an input keeps `text`; those rules are what stops a lifted picture or a selection, there is no document `selectstart` or `dragstart` listener); `contextmenu` is cancelled outside an input | `app.css`, `initGuard` |
| Several fingers | first finger down is the primary; a second one down while it is still down makes the whole gesture a non-tap, and its click is dropped (`touchStep`, `tapAllowed`); a primary touch (`isPrimary`) starts the count afresh, so a touch that never lifted (a home-bar swipe, a call) cannot leave later taps dropped | `lib.js`, `initGuard` |
| A palm | a touch whose `radiusX` or `radiusY` is above 46 px (`isPalm`) sets a `palm` flag in `touchStep` (a passive `touchstart` listener: the page still scrolls); while it is set the click that follows is dropped at the document click handler, before any target test, so the player, the Grown-ups sheet and the search scrim are covered too; the next first finger that is not a palm clears it; where Safari reports no radius it is 0 and never a palm (not verified on a device) | `lib.js`, `initGuard` |
| A tap that dismisses the tile menu | the menu closes on `pointerdown` of its scrim (the page is live at once); the click of that same tap, for 400 ms (`swallowUntil`), is dropped so it never opens the poster under it | `openTileMenu`, `initGuard` |
| Mashing | after one navigation tap is accepted, the next is dropped for 350 ms (`MASH_MS`, `mashDue`), page wide, outside the player and the grown-ups sheet; a state toggle repeats freely and does not start that lock (the sort label, arrow and rows, the tabs, the search close, the hearts, the pills); the search button stays under it; opens of the sheet and the menus are already one-at-a-time | `initGuard` |
| Edge swipe back | at start the first history entry is marked as an anchor and the page is pushed after it, so a swipe back from Home lands on the anchor and `history.go(1)` brings the child back (`anchorAction`); the on-screen Back goes back only while there is an app entry to go to (`S.i > 1`), else Home | `lib.js`, `goBack` |
| Walked away | hidden (locked, another app) for 3 minutes or more (`RETURN_HOME_MS`): coming back lands on Home, no sound, menus and search closed; the playing position is already saved on hide | `shouldReturnHome` |

Always-recoverable exits: the search X, the player's close, the menu scrim, the grown-ups Close and Escape each close their overlay; nothing is a trap. Measured in the Simulator (iPad Pro 11-inch, Safari 26.5): viewport meta as set, computed `touch-action` `pan-x pan-y` on the body and a card, callout `none`, a cancelled `contextmenu` on a card and on nothing in the input, a cancelled `gesturestart`, three clicks in a row on a poster gave one navigation, a click after the lock went through, `history.back()` from Home stayed on Home with the state back at entry 1, no console errors.
**Only a real hand can verify:** an actual two-finger pinch and its snap back, double-tap zoom, the palm radius numbers Safari reports, the force-touch preview, the home-bar and edge gestures with Guided Access on, and the 3-minute return after a real lock.

## Sort control polish (5.6.1, #42)

Owner, 2026-12-09: the selected option takes the button's teal, the divider is shorter with less space around it, the pop-out padding shrinks, the option icons match the button's. Measured in the Simulator (iPad Pro 11-inch, `claudedocs/research/2026-12-09-sort-control/`):

| | before | after |
|---|---|---|
| Selected option fill | `#2b1a00` dark pill with a cream ring | `var(--mint)`, the same token as the closed button (rgb 78, 230, 192), ink `#2b1a00` on it: contrast 10.72:1 (tested at 7 or more) |
| Divider height | 43.19 px (54% of the 80 px button, taller than the 40 px glyphs) | 24 px (60% of the glyph height, `calc(var(--gl) * .6)`), 3 px wide |
| Space glyph box to divider | 20 px each side (the cells were 80 px wide) | 10 px each side (`--gg` = half the outer space `--go` = 20 px); the outer space is unchanged. The button is 143 px wide (was 163) and the same for every mode |
| Ink gap icon to divider and divider to arrow | 22.5 and 25.5 px | default book 16.5 and 16.0; calendar 13.0 and 16.0; star 12.0 and 16.0 (the three glyphs have different ink widths inside the same 40 px box; the boxes are equal, and a +-.5 px trim evens the default book) |
| Pop-out padding and gap | 8 px and 6 px | 3 px and 3 px: the selected item is 3 px from the container edge (measured 3.0 left, 3.0 right, and 3.0 top for the first item or bottom for the last) |
| Corner radii | container 44, item 36 | container 39 = item 36 + 3 gap: concentric; 36 is half the 72 px item height, so the item is a full pill |
| Option icon | 32 px box, stroke 3.4 | 40 px box, stroke 3.6: the closed button's icon box (40) and stroke (3.6); the tick stays 32 px |

The ring around the container is a `box-shadow`, so nothing is clipped. Sounds, the item spring and the half-speed motion are unchanged. Screenshots: `screenshots/v561-*`.

## Instant sound (5.11.0, #43 part 1)

Owner, 2026-12-09, on a device: "UI sound effects seem delayed--we need to preload them in the browser for instant playback."

- **Cause, measured** (`claudedocs/research/2026-12-09-sfx-latency/measurements.json`). Before 5.11.0 the audio context was created only on the first touch (`web/sfx.js`, `unlock()`), all 35 clips (the 18 UI clips and the 17-clip shake pool) were decoded only after that (121 ms in the Simulator, longer on a phone's CPU under a running animation), the first press sound was dropped outright (`sfx()` saw no running context, called `unlock()` and returned false), every later press sound started on `click` (after the finger lifted), and each play created a source and a gain node. nginx sends `no-cache` on `location /`, so each clip also revalidates once per load.
- **Now.** The context is created at load, suspended; the 18 UI clips (91,679 bytes) are fetched and decoded in the background right after first paint (wall 294 ms in the Simulator, all 18 ready before any touch; `decodeAudioData` works on a suspended context), one gain node per clip is made once. The shake pool (17 clips, about 246 KB) loads only at the wobble level 'Tilt and shake', on the first touch or when that level is turned on, not at start. The context is resumed from the first `pointerdown` or `touchstart` in the capture phase, on `visibilitychange`, on `pageshow` and whenever it is not running (iOS 'interrupted'), with a one-sample silent buffer played so the first real sound does not pay for a cold output. A sound asked for while the context is resuming starts the moment it runs if that is within 300 ms.
- **Which sound starts when** (`PRESS_DOWN` in `web/lib.js`). On pointerdown: heart (the state it is going to), sort arrow and sort option, footer toggle, search button and its X, long-press menu option, Back, the big Play buttons. These fire 80 to 150 ms before a click. On click: poster cards, episode rows and recents tiles (a swipe that starts on them stays silent), and every sound that follows an action (page-forward, item-opened, long-press-start and menu-open, error, search-key, fullscreen-enter). A press sound that already played from pointerdown makes the click-time call for the same event drop itself for 900 ms; the per-event cooldown is unchanged.
- **Debug line.** `?sfx=debug` (or `?motion=debug`) shows the context state, clips ready, bytes, decode time, `baseLatency` (0.003 s in the Simulator), `outputLatency` (Safari does not expose it) and the last landing-to-start latency.
- **Only a real iPad can show:** the hardware output latency of the speaker path, landing-to-start on a running context (the Simulator cannot unlock audio from synthetic events), and the finger-down to click gap.
- **Header block for nginx (to add after the HTTPS work lands; `rootfs/` is not touched here).** Inside the server block, before `location /`:

```
location /audio/ {
    add_header Cache-Control "public, max-age=604800";
}
```

  Clips keep their file names, so a changed clip needs a new name or a 7 day wait; use `max-age=86400` if clips will change often.

## Notch curves: air, tangent scoops, a hard top edge (5.11.1, #43 part 2)

Owner, 2026-12-09, on a device: more space around the buttons and the notch's curve, the curves much more visible by removing the black fade of the purple background, a sharp line between the purple and the browser UI, and the scoop smoothly disappearing into the top edge; then "yes that's fine to keep a minimally thin black bar at top."

| | 5.4.0 | 5.11.1 (834 px iPad portrait, Simulator) |
|---|---|---|
| Gap, button round end to scoop | 6 px | 18 px (`notchArc`, at most `NOTCH_GAP` 24 px) |
| Scoop radius | 46 px | 58 px (button radius 40 + gap) |
| Buttons from the screen edge | 4 px | 14 px (`--edgeL`, `--edgeR`) |
| Buttons from the top | 10 px | 26 px (`--ctop`) |
| Black band along the top | 4 px, a hard edge, scoops started at its lower edge | 8 px (`--tb`, `NOTCH_BAND_MIN`), hard lower edge, scoops tangent to it |
| Notch body | 130 px tall | 146 px (40 px below the buttons, as before; #44 shortens it) |
| Page background at the top | `linear-gradient(--bg, --bg2)`: the darkest purple at the very top, a dark fade under the black | `linear-gradient(--bg2, --bg)`: the lightest purple at the top, so the top edge is a hard line |

- **What drew the dark fade:** `body::before` (the fixed glow layer, `web/app.css`): its base was `linear-gradient(180deg, var(--bg), var(--bg2))` with `--bg` #1b1140 at the top. Computed styles on the finished page: `#topband` and the notch have no background image, shadow, filter or backdrop filter (solid `rgb(0,0,0)`); `body::before` is the radial title-colour glow over the purple gradient (rgb 44,26,107 at the top to rgb 27,17,64 at the bottom).
- **Tangent at the top edge.** A scoop is a quarter circle concentric with the button's round end; its far end is the TOP of the circle, where the tangent is horizontal, and the band's lower edge is exactly there (`tb = cy - R`, tested), so the curve runs flat into the top edge with no corner (0 degrees; zoom crops `screenshots/v5111-zoom3x-*`). Where the buttons sit lower (an iPad home-screen app, status bar), the gap stays capped at 24 px and the band gets thicker instead. One closed `path()`: no seam.
- **How thin the band can be (iOS 26 colours its top bar from a fixed element at the top edge; Simulator, iPhone 17 Pro, chrome pixel read from the screenshot, 3 runs each):** 8, 12 and 20 px black 3 of 3; 6 px black 3 of 3; 4 px black 2 of 3 (purple once); an element taller than the visible band, clipped with `clip-path` to a thin strip, black 2 of 3 (the sampler is not reliable and does not follow the clip). So the band is the element itself, 8 px, no clip. With the final build: chrome black 3 of 3 on the iPad and 3 of 3 on the iPhone (`chrome-colour-runs.txt`). On a phone the real `#topband` supplies it; on an iPad the notch does.
- Screenshots and measurements: `claudedocs/research/2026-12-09-notch-curves/`.

## Less top padding, a shorter notch, a bare triangle, one glyph line, no recents no notch (5.12.0, #44)

Owner, 2026-12-09: the first row of posters should start just below the notch (iPad landscape had it almost half way down), the notch a bit less tall, the Play button just a large yellow triangle, the four top-row glyphs on one optical line, no notch without recents, and the notch first shows when the first user-played video is exited.

**1. Top padding.** The Home padding was `--top` (already controls plus 8 px) plus `--sb` again plus the notch's hang plus 24 px: the 80 px controls were counted twice. Now (`web/app.css`, tokens `--sat`, `--ctop`, `--sb`, `--nextra`, `--ngap`): no notch = controls' bottom + 16 px; gap notch = controls' bottom + the 8 px hang + 16 px; phone row notch = controls' bottom + 12 px + the 96 px row + 16 px. `--nextra` equals `NOTCH_EXTRA` (a test compares them). The first poster row's top measured (Simulator, notch showing), before to after: iPad landscape (1180 x 820) 262 px (32.0%) to 134 px (16.3%); iPad portrait (834 x 1124) 262 (23.3%) to 134 (11.9%); iPhone portrait (402 x 714) 254 (35.6%) to 234 (32.8%); iPhone landscape (844 x 390) 262 (67.2%) to 134 (34.4%). The first row sits 20 px under the notch (16 px padding plus the row's own 4 px). With no notch: 128 px at every size (11.4%, 15.6%, 17.9%, 32.8%). Nothing else needed room: the Back and close buttons are on the detail pages, where the notch is not drawn.
**2. Notch height.** 146 px in 5.11.1 (130 in 5.4.0) to 114 px on the 834 px iPad: it hangs 8 px under the 80 px controls (was 40) and its tiles are as tall as the controls (80 px, were 112), so the tile row is centred on the controls' centre line. The 18 px scoop gap, the tangent arcs and the 8 px band are unchanged. (Measured from the viewport top, 114 against 130 is 12% shorter; the controls sit 16 px lower than in 5.4.0, so measured from the controls' top it is 88 against 120, 27% shorter.)
**3. Play glyph.** A bare `--sun` triangle: no disc, no ring, no shadow. The button is a transparent 72 px by tile-height tap target; the triangle is an svg (68 px until 5.24.0, 54 px from 5.25.0, `NOTCH_PLAY_ICON`) whose rounded stroke makes the ink 45 px wide by 51 px tall at 68 px (64% of the 80 px tile) and 36 px by 40.5 px at 54 px (50.6%). It sits 1.9 px right of the box centre at 68 px, 1.5 px at 54 px (the shift scales with the box), so its centroid, not its box, is on the button's centre. Press feel and sound are unchanged.
**4. One glyph line.** `GLYPH_SHIFT` in `web/lib.js`, computed by `alignShifts` from ink centroids measured on rendered pixels (`claudedocs/research/2026-12-09-glyph-align/`: `align.mjs` renders the six sort states and saves element screenshots, `align.py` measures ink top, bottom and centroid, re-run both to check). Row centre line y = 66 px. iPad (2x), centroid before to after: book 66.59 to 66.07, calendar 66.37 to 65.90, star 67.18 to 66.04; arrow up 64.14 to 66.08, arrow down 67.86 to 65.92; magnifier 62.95 to 65.97; Play triangle 66.00 (it was already centred). Shifts in CSS px (positive is down): book -0.59, calendar -0.37, star -1.18, arrow up +1.86, arrow down -1.86, magnifier +3.05, triangle 0; applied with the individual `translate` property, which runs before `rotate`, so the arrow's turn is unaffected. Residual after: 0.10 px at most on the iPad at 2x and 0.11 px at most on the iPhone at 3x (limits: 0.5 px at 1x, 1 px at 3x). The magnifier's 3.05 px takes back, on the vertical axis only, the up-shift #34 gave it; its left shift stays. On a phone in portrait the triangle is in the notch row under the controls and is centred on that row (the table's line for it is the row centre).
**5. No recents, no notch.** `notchShouldShow(n)`: with no recents the notch element is `display: none` (`data-empty`), there is no body and no arcs, and `body[data-notch="off"]` shows the thin 8 px `#topband` so the chrome is still black (3 of 3 runs in 5.11.1). A recent is written at the first `play` event of the player's video (`recordPlayed`), with no minimum watched time, from any start: a tap, a resume, the random button or a shake. So any of those makes the notch appear; the rule for the notch is the rule for the recents, nothing else.
**6. First appearance.** `notchStep(shown, wants, atHome)` decides: away from Home nothing is drawn or changed, so the recent written while the player is open does nothing yet; the next time Home is the visible view (back from the show page or the movie page, a back swipe, which is the same history route) the notch makes its drop-in once (the 5.4.0 bounce, tiles staggered, same sound pairing). Recents that were there at load enter once at the first Home draw. Later returns find it drawn and animate nothing (the strip just fades with the page, `.leaving` is gone from leaving Home). If the recents vanish while on Home it slides out (`.leaving`, then hidden). `body[data-notch]` is set from the cached profile before the first paint so the page does not jump. Simulator, fresh profile (`norec=1` test hook): no notch and no band element height at Home; recents written in the player; closed to the movie page: no animation start; back to Home: one `notch-drop` start and one `drop-in` per child (2 for one recent), the notch ends at `transform: none`; no console errors. Screenshots and a frame strip (the animation slowed 12x): `claudedocs/research/2026-12-09-notch-top-padding/screenshots/`. Not exercised in the Simulator: the slide-out when recents are cleared (the pure decision is unit tested), real back swipe.

## A smaller footer toggle, a see-through notch, a one-element pull to refresh, a calm refresh (5.13.0, #45)

Owner, 2026-12-09: the footer toggle about 20% smaller, on a black to dark gray 80% blurred background; the notch from 100% opaque at its top to 80% at its bottom edge; the pull-to-refresh "way too complicated", and (amendment) "its not just the pull and release animation itself its all the attending animations e.g. the rest of the page before/after refresh is just too much".

**1. Footer toggle 80% size.** One token, `--ts: .8` on `.toggle` (`TOGGLE_SCALE` in `web/lib.js`; a test compares them), multiplies the button height, label size, the pill's padding and its width cap (680 px to 544 px); the emoji and the overlap rule (`--tp`, `TAB_OVERLAP`) follow because they are in em and in the pill's own measure. The phone-portrait inset (`--padx / 2`) and the safe-area bottom are unchanged. Simulator, before to after (CSS px): iPhone portrait 402 x 714: pill 80 to 64 high, button 68 to 54.4, label 22 to 17.6, emoji 24.2 to 19.4, dock 92 to 76; iPad portrait 834 x 1124: pill 91.2 to 73 high and 680 to 544 wide, button 79.2 to 63.4, label 43.4 to 34.7; iPad landscape 1180 x 820: pill 108 to 86.4, button 96 to 76.8, label 44 to 35.2; iPhone landscape 844 x 390: pill 76 to 60.8, button 64 to 51.2, label 43.9 to 35.1. Every height is 80.0% of before. The smallest button is 51.2 px, over the 44 px tap floor, so no invisible padding was needed. The iPhone label is now 17.6 px, under the 22 px smallest-text floor the first brief set: that is the owner's 20% taken at face value, and it is the one number to look at on a real phone.
**2. Footer background.** `linear-gradient(180deg, rgba(0,0,0,.8), rgba(28,28,30,.8))` (black to #1c1c1e, each stop at 80% opacity) with `blur(14px)` in both `-webkit-backdrop-filter` and `backdrop-filter`, on the pill itself (no transformed container; the dock is a plain fixed box). Tested in the Simulator over a black and white stripe layer 5 px wide: the stripes' variation outside the pill is 124 of 255, inside it 1 (a flat gray), so the blur works; the pill's rounded corners show no clipping. Measured gray over a 50% stripe average: 27 at the top, 37 in the middle, 47 at the bottom, as the 80% alpha predicts. The modal search's blur layer (z `--z-scrim`) is above the dock (`--z-dock`): checked in a screenshot and by the existing z-order test. Contrast of the unselected label `--muted` #d6cfff on the pill, worst case first (a white poster behind it, 20% showing through): top 8.56:1, middle 7.24:1, bottom 6.09:1; over a black poster 14.2 to 12.2:1. The selected oval is unchanged: #2b1a00 on #ffd23f, 11.63:1. All pass AA (4.5:1) and AAA for large text.
**3. Notch opacity.** The same single clipped shape now has `background: linear-gradient(180deg, #000 0, rgba(0,0,0,var(--notch-a)) 100%)` with `--notch-a: .8` (`NOTCH_ALPHA_BOTTOM`): alpha 1 at the top, where it joins the top band, and .8 at the bottom edge. It is one gradient on one `clip-path` element, so the body, the arcs and the band are one surface with no seam. The tiles and the play triangle are children and stay fully opaque; there is no backdrop blur on the notch (the tile row stays readable over a poster, see the screenshot), so none of the Safari seam and flicker classes apply. Measured on the iPad from a screenshot with a white layer behind the notch: the top pixel row is 0 (black, the band), the bottom rows are 50 to 51 of 255, which is 80.2% alpha (20% of white). Contrast at the 80% end over the worst case, a white poster (background #333): the yellow play triangle 8.75:1, the white playback bar 12.63:1; over mid gray 12.05 and 17.4; over black 14.54 and 21. On a phone in portrait the notch is the rounded row under the controls and gets the same gradient. Screenshots: `claudedocs/research/2026-12-09-footer-notch-pull/screenshots/`.
**4. Pull to refresh.** ONE element, `#ptr`: a 64 px yellow circle with one glyph. It fades in with the pull (`pullFrame` in `web/lib.js`), and its down arrow becomes a check at the threshold (`PULL_FIRE`, 150 px): a glyph swap, no motion. Released past the threshold it stays where it is and spins once (the individual `rotate` property, `--dur-jelly`, one animation) while the page reloads; released short it slides up and fades out (one transition on transform and opacity, `--dur-fast`). Every other element, ring, bounce, pulse, trail, text and the pink ready colour is gone. Transform, rotate and opacity only; durations through `--spd`. Reduced motion (`--mv: 0`): it does not move or spin, it only fades. One sound at the release (`page-forward`), none before. Guards kept from #34 and #37: not during a long-press, menu or search; not from the notch, the controls or a horizontal swipe; a second finger cancels; one reload (a pull while the first spins does nothing). Simulator, with the real touch handler: a pull to the threshold shows the check, a short pull ends with the arrow back, a pull from the sort control, with two fingers, sideways or when scrolled does nothing, a second pull after the first does not reload twice.
**5. A refresh is calm.** The whole refresh, not only the indicator. The rule: a reload that a pull (or the boot watchdog) causes comes back still, fully drawn, silent and at the top; a cold launch from the icon and a first visit keep their intro as designed.
- Before and during the pull nothing but the indicator changes: the page is never offset or scaled, nothing redraws under the finger (`S.holdDraw`: a redraw asked for meanwhile waits and runs if the pull is let go short), no notch, tile, poster, footer, sort or search animation starts, no sound. Measured on the Simulator with a mutation observer over the whole page: `#ptr` style written 30 times and its glyph swapped once, nothing else; scroll position and document height unchanged; 0 animationstart and 0 transitionrun events.
- The flag: `km.v1.calm` in sessionStorage, set just before `location.reload()` by the pull (through `window.__kmRefresh` in `index.html`, or `markRefresh` in `app.js` when that is missing) and by the boot watchdog's `heal` reload. `takeRefresh` at boot reads it once and clears it (true only within 60 s: `CALM_WINDOW_MS`); `calmRoute` limits it to a reload that lands on Home, because a detail page keeps its own entrance. Private mode (no storage): no flag, the intro plays, nothing throws.
- On that boot `html[data-calm]` is set before the first draw. It is one block at the end of `motion.css` (and so of `app.css`): `animation: none` on the Home intros by selector (`.card.enter .poster`, `.strip.arrive`, `.arrive .stplay`, `.arrive .mini`, `.arrive .mbar::before`, `.tiles .ep.enter`, `.hero`, `.page h1`, `.pstage.in`) and `transition: none` on the image fade-ins. It is not on `*`: presses, menus, hearts and the scroll-linked row tilt keep working. In `app.js`: `enterCards` and `arriveStrip` return early, so the posters appear and the notch is drawn without the drop when there are recents; the sound wrappers stay quiet until the first pointerdown, touchstart or keydown (the 18 clips still preload); the page is scrolled to the top and fades in once, `body.calmfade`, 180 ms at speed 1 (`--dur-calm`, 360 ms at the shipped half speed).
- It ends at the first click or hashchange (`endCalm`): the `.enter` classes are removed first, so that lifting the override cannot start an entrance, and then normal motion is back (checked: the first tab tap after a calm boot ran 12 poster pop-ins and the tab blob).
- Counts, iOS Simulator, from the pull until 3 s after the new page is up, 5.12.0 before then 5.13.0 after, identical on iPhone and iPad: during the pull 0 and 0 (one element changes); at the release 1 animation (the old build: a transition and a spin, on two elements) then 1 (`ptr-spin`); after the reload 22 animationstarts and 262 transitionruns (the old build: 12 `card-in`, the notch drop and 5 tile drop-ins, 2 `bar-fill`, 2 `row-tilt`, 131 image fades each on opacity and transform) then 3 animationstarts and 0 transitionruns: the one `calm-in` fade and 2 `row-tilt`, which are scroll-linked (they move only when the row is scrolled). A plain reload without the flag still shows the old 22 and 262, so the intro is intact. Frame strips of the whole cycle: `claudedocs/research/2026-12-09-footer-notch-pull/screenshots/refresh-cycle-frames-*.jpg`; the event recorder is a test hook in the Simulator copy only (`scripts/test-hook-recorder.html`).
- Not tested: the real device, whether the reload in an installed home-screen app keeps sessionStorage across the reload (it does in Safari and in the Simulator), and the silence itself (the Simulator cannot unlock audio; the wiring is unit tested).

## A static black strip, a notch part that drops in under it, a plain spinner (5.14.0, #46)

Owner, 2026-12-09 (5.13.0 on a real iPad): "on page load in safari the top ui bar does not seem to be black as planned? the new pull to refresh animation is terrible! for ipad / iphone testing just use safari responsive design mode for now please", then: "ah i now understand why the ui bar is purple its because the top strip that gives it color isn't animated in until later. instead, lets leave the strip always there when there are recents to display and only animate in the notch part".

**1. Cause.** Safari colours its top bar from what is painted at the top edge when the page loads, and does not look again. In 5.13 the black came from two places, both late: `#topband` lived inside `#home` and was `display: none` until script ran (and on detail pages, and with search open), and on an iPad the notch supplied the black, dropping in from above the screen on a normal load. So at first paint the top edge was the page purple. After a pull-to-refresh the notch was already in place (calm boot, #45), which is why the bar was black then and not after a normal refresh. Measured in WebKit before the change (5.13.0): no black row in the static HTML before script; black only 8 css px on Home without recents; none on the movie page; hidden with search open.

**2. Two pieces, not one.**
- **The strip** (`<div class="topband" id="topband">`, first child of `body` in `index.html`, plus the same rule inline in the head so it paints before `app.css`) is a static `#000` band, `position: fixed`, 8 px (`--tb`: `max(8px, safe-area top + the gap above the buttons - 24px)`, so on a phone it covers the status-bar region), `z-index: var(--z-band)` (200, above every layer including the player), `pointer-events: none`. It is there in EVERY state: first byte, Home with or without recents, every other page, search open, the player. Nothing may animate, transform, fade, hide or `display: none` it or its ancestors (`html`, `body`): that is why the calm refresh no longer fades the body (`calm-in` is removed). The owner's sentence described the recents case; I read it as not asking for a purple bar in the other states, so the strip stays everywhere. If no strip without recents is wanted, remove the element's first-paint presence there; the tint will then be the purple again.
- **The notch part** (`#strip`, `.strip`) is the body between the two corner buttons with the tangent scoops and the rounded bottom corners. `notchPath` now returns that part only: it starts at the viewport top between the two circle centres and runs UP under the strip (the strip is painted above it, `--z-band` > `--z-strip`), so the join is covered at 1x, 2x and 3x. Its arcs are tangent to the strip's lower edge. Its background is `linear-gradient(180deg, #000 var(--tb), rgba(0,0,0,var(--notch-a)) 100%)`: 100% down to the strip's lower edge, then 100 to 80% (#45). Only this part runs the dramatic slide (`notch-drop`, tile stagger, `notch-out`); it slides in from under the strip. With recents appearing for the first time (#44) only the notch part drops in; the strip is already there. The phone row mode (no scoops) keeps its own rounded row under the strip.

**3. How thin and why.** 8 px until 5.50.1; 4 px since 5.51.0 (#85, the owner's ask; the numbers are in the last section). In the iOS 26 Simulator 4 px was flaky (the tint sampler did not always pick it up), 6 to 8 px and up was reliable; 8 px is the thinnest value that was reliable. macOS Safari's tab bar tint could not be sampled here, so `?band=<px>` (a tuning knob in `index.html`, sets `--tb`) lets the owner try other thicknesses in Safari. Not measured: iOS chrome in an installed app, and real devices.

**4. Pull to refresh is the platform's spinner.** `#ptr` is one element: the conventional 12-spoke thin grey-white activity indicator, 28 px (`PULL_SIZE`), no disc, no colour, no text, fixed centred between the two corner buttons on the controls' centre line (a first try under the controls sat over the notch tiles). A dead zone of 24 px (`PULL_DEAD`), then its opacity follows the pull to full at the 150 px threshold (`pullFrame`, `web/lib.js`); no scale, no bounce, nothing else moves. Released past the threshold it spins linearly (`ptr-spin`, 800 ms x `--spd` per turn, `--mv: 0` = no spin) until the reload, with `page-forward` at release only; released short it fades out (`--dur-fast`). Minimum drag from the very top 80 px (`PULL_MIN`); one touch only; once fired it cannot fire again. The calm refresh of #45 stays, minus the fade.

**5. Load kinds, top 12 css px at x = 4, mid, width - 4 (WebKit via Playwright, recents seeded), `#` is black.** The strip rows (left4, right4) are `########....` (8 px black) in every row of every load kind, at 393x852, 834x1194, 1180x820 and 844x390: first paint with script and stylesheet blocked, first visit at 80 ms and loaded, normal reload at 80 ms and loaded, calm reload at 80 ms and loaded, back-forward at 150 ms and loaded. The middle column is deeper black where the notch part is (and not yet there in the first 80 ms): the strip is identical for every load kind, which is the point. Data: `claudedocs/research/2026-12-09-top-band/` (`band.mjs`, `loads.mjs`, `drop.mjs`, `pull.mjs`, crops).

**6. Testing method.** Playwright WebKit with device viewports (iPhone 393x852 and 844x390, iPad 834x1194 and 1180x820), not the Simulator (off limits this run) and not Safari Responsive Design Mode (it cannot be scripted; macOS Safari automation needs Develop > Allow Remote Automation, and capture needs Screen Recording permission). Not shown: real touch, momentum, iOS chrome or toolbar tint in the installed app, the real tab-bar colour in macOS Safari. The owner retests the tab bar colour in Responsive Design Mode.

**7. Tests** (`tests/lib.test.mjs`): the strip element is the first child of `body` in `index.html` with an inline rule and one CSS rule, no display, visibility, opacity, transform or animation rule on it or on `html` or `body`, at top level (no media query), `--z-band` above `--z-player` and `--z-strip`; one theme-color `#000000`; `notchPath` is the notch part only (starts at the top between the circle centres, no band of its own, tangent arcs); the notch gradient is opaque down to `--tb`; the `#ptr` rule set and `pullFrame`.

## The Play triangle close to the wall, the recents further apart (5.15.0, #47)

Owner, 2026-12-09: "the play button in recents notch area should shift leftwards to give less spacing from notch edge and more spacing before the recents. give more spacing between each recent."

Three spacings, all measured from the triangle's ink (the yellow pixels), not its box, and all tokens in `web/lib.js`:

| spacing | before (5.14.0) | after (5.15.0) | token |
|---|---|---|---|
| notch wall to the triangle | 39.5 px | 16.5 px (iPad 834 and 1180, 16.8 on the 844 px phone landscape) | `NOTCH_PLAY_WALL` = 16 |
| triangle to the first recent | 13.5 px | 31.5 px (31.2 on the phone landscape) | `NOTCH_PLAY_TILE` = 32 |
| between recents | 8 px | 14 px | `STRIP_GAP` = 14 |

- **How.** The glyph is not moved. The button stays a transparent 72 x tile-height target (`NOTCH_PLAY`) with the triangle inside it (`NOTCH_PLAY_INK`: ink left 23.5 px and width 45 until 5.24.0, measured from pixels at four viewports; 22.875 and 36 from 5.25.0, computed from `NOTCH_PLAY_ICON`). `playLayout(padFromWall)` returns the button's margins: a negative `margin-left` (its transparent left slack reaches past the wall, 7.5 px in the gap notch, 15.5 px in the phone row, whose own padding is 8) and a positive `margin-right`; `renderStrip` writes them as `--play-ml` and `--play-mr` on `#strip`, and `.stplay` reads them. The part of the button inside the wall is still at least 44 px wide (64.5 px). The box padding on the left is the wall itself (it was the wall plus 16).
- **Clear of the corner.** The triangle is 51 px tall about the controls' centre line; the rounded bottom corner (radius 26) starts 22 px below that line, and its curve is 0.24 px from the wall at the triangle's lowest point, so a 16 px gap clears it (tested).
- **Whole tiles that fit** (`stripFit` over 40 movie tiles, room = the notch between its walls minus the leading spacing and the right padding; before gap 8 and 114 px fixed, after gap 14 and 109 px fixed): iPad portrait 7 to 6 (room 433 to 438 px), iPad landscape 12 to 11 (779 to 784), iPhone landscape 7 to 6 (443 to 448), iPhone portrait (the full-width row) 4 to 4 (267 to 264). One tile fewer on three layouts is the price of the wider gaps (a tile is 53.3 px, the gap 14 px). The notch still shows only whole tiles.
- **Kept.** The centre-line alignment of #44 (triangle centroid minus the controls' centre line: -0.5 px on both iPads, -0.33 px on the phone landscape, all within 0.5 px), tap and long-press, the playback bars, the 80% notch fade, the arcs and the top strip: untouched.
- **Method.** Playwright WebKit at 393x852, 834x1194, 1180x820 and 844x390 with the recents profile seeded (4 recents), not the Simulator and not Safari Responsive Design Mode; `claudedocs/research/2026-12-09-notch-spacing/` holds `spacing.mjs`, the before and after JSON and before-after crops. Pure tests: `notch spacing (#47)` in `tests/lib.test.mjs`.

## A steady footer toggle, and no "Getting the shows ready..." (5.16.0, #48)

Owner, 2026-12-09: "remove the "getting the shows ready..." message at load. fix jerky emoji/text label movement at load of tv shows and movies toggle. it may be related to the overlapping center area method we implemented?"

**1. The loading message is gone.** The `<p id="loading">` element, the code that hid it (`app.js`, three places) and the watchdog's line for it are removed; `.state` still styles the empty and error panels. Between the first paint and the arrival of the library the page shows the black top strip, the footer toggle and the purple page, nothing else (library delayed 2 s, 700 ms in: `#empty` and `#error` hidden, 0 cards, page text only the two toggle labels; `claudedocs/research/2026-12-09-toggle-load/before-library-arrives-700ms.jpg`). No "nothing here" flash: `#empty` stays hidden until the library has been read. A real failure (no library, or a boot that throws) still shows the friendly panel "Oh no! The shows are asleep. Is the drive plugged in?" with Try again.

**2. The jerk, and its cause.** Yes, it was the overlap method (#31), in its measuring half. Sampling the toggle on every animation frame from document start (`toggle-shift.mjs`, WebKit via Playwright, 4 viewports): at the first frame (22 to 26 ms) `--tp` was the CSS default 24 px; about 75 ms later (t = 97 to 99 ms) `fitTabs` in `web/app.js` (the ResizeObserver, `document.fonts.ready` and orientationchange handler, `app.js:1284-1289` in 5.15.0) measured the two label boxes and wrote `--tp` = 37.6 to 39.5 px. In that one frame the ovals moved 27 px and the labels 11.6 px (iPad portrait: the first button's left edge 176.9 to 149.8, the label 200.9 to 189.3), a visible jump. On the iPhone portrait the first sampled frame was at 102 ms and already final.

**3. The fix: static CSS from the first paint, nothing measured.** `fitTabs` is deleted. `.toggle` is a size container (`container-type: inline-size`; its own width is `min(100%, 544px)`, independent of its content, so the containment changes nothing) and `--tp` is `lib.js` `tabPad()` written as a calc of its content width: `clamp(22px, (100cqw - (w1 + w2) * fs) / 3.5, 64px)` (`3.5` is `4 - TAB_OVERLAP`). The two labels sit in boxes of a fixed width (`--w1` 6.4 em for TV Shows, `--w2` 5.05 em for Movies; 6.65 and 5.27 below 423 px viewport width, where the label is at its 22 px minimum and the emoji's advance is relatively wider), with a fixed line height (1.15) and the emoji in its own 1.3 em box. The em widths are the measured widths of the real labels. The selected state is known at first paint: the app always launches on Home with neither oval selected (`aria-pressed="false"` in the HTML), so no oval has to move at load; the jelly animation of an oval is the existing, designed motion on a tap.
- **Result, per animation frame, first 2.8 s, 4 viewports (393x852, 834x1194, 1180x820, 844x390): ONE distinct geometry state each (it was two on the three wide layouts), from the first frame, also with the library delayed 1.5 s.** `PerformanceObserver` `layout-shift` is not implemented in WebKit (no entries are produced), so the per-frame rectangle sampling is the measure.
- **Distances kept** (final state, before then after): label to label 59.20 then 58.77 px (iPad portrait), 56.42 then 56.30 (iPad landscape), 57.61 then 56.72 (iPhone landscape), 64.08 then 64.11 (iPhone portrait); the neighbouring label's clearance from the selected oval (0.5 p) 19.73 then 19.60, 18.81 then 18.77, 19.21 then 18.91, 21.36 then 21.37 px. Largest change 0.9 px. The buttons are within 0.3 px.
- **Not covered:** a cold font cache (the fonts are the system's, there is no web font to wait for), a throttled network for the toggle (it has no network dependency: the labels are in the HTML), a different system font on a non-Apple device (the em widths are measured on Apple's rounded font and emoji).
- Tests: `tests/lib.test.mjs`, "toggle geometry is static CSS from the first paint (#48)": app.js has no `fitTabs`, `tabPad` or `--tp` write; `.toggle` has the container and the calc; the label and emoji boxes are fixed; the calc equals `tabPad` at the four sizes; the loading string, element and code are absent from `index.html`, `app.js` and the CSS; the error panel stays.

## The footer toggle pops in on a first load (5.17.0, #49)

Owner, 2026-12-09: "on first page load the tv shows/movies toggle should pop in from invisible scale at its center and playfully bounce larger/then back into final look. this should happen AFTER the page content loads (on first load)."

- **When.** A first load only: a cold launch from the icon, a first visit, a plain reload. Not a calm reload (a pull to refresh or the watchdog's reload, #45), not a tab switch or any later navigation, not a return from the player, not a bfcache restore (no boot runs, and the attribute below is already past `wait`). The pure rule is `togglePopWanted(store, now)` in `web/lib.js` (a peek at the calm flag within `CALM_WINDOW_MS`; it never clears it, `takeRefresh` does that at boot); `togglePopNext(current, kind)` lets only a waiting toggle change, once.
- **How it is hidden before the first paint.** A small classic script with `id="pop"` in the head of `index.html` asks the same question (an ES5 copy; a test runs it in a sandbox against `togglePopWanted` for seven flag states) and sets `html[data-pop="wait"]`. Without that attribute (a calm boot, or no script) the toggle is simply there. While waiting, `.toggle` runs `toggle-wait` (`visibility: hidden; opacity: 0`) for `--dur-failsafe` (1500 ms x `--spd` = 3 s at the shipped half speed) and then the animation just ends: no fill mode, so a page that never calls the toggle in still shows it. `visibility: hidden` means no taps and no focus while it waits. The dock and the toggle's layout never change (offset size and dock rect identical in every sampled frame).
- **The pop.** `app.js` `revealToggle('go')` runs after the first `route()` has drawn the screen: two animation frames and `TOGGLE_POP_DELAY_MS` (250 ms, real time) later it sets `html[data-pop="go"]`, which plays `toggle-pop` (`--dur-pop-toggle`, 900 ms x `--spd` = 1.8 s) on the pill: individual `scale` 0, 1.18 at 55%, .95 at 78%, 1, and opacity 0 to 1 in the first 15%, about the pill's own centre. Only `scale` and `opacity` move (never `transform`, size, margin, inset, or the dock). The existing event `footer-toggle` plays with it (it is quiet until a touch has unlocked audio, like every sound; no new clip). `--mv: 0` and `prefers-reduced-motion` give the plain fade (`fade-in`).
- **Fail-safe.** If the library never arrives, the toggle still appears within 3 s of the first paint: `revealToggle('plain')` from a timer set at boot for `TOGGLE_POP_FAILSAFE_MS` (3000 ms) after navigation start, from both boot failure paths (immediately, with the error panel), and the CSS fail-safe above if script itself is dead. `plain` is one fade, not the pop.
- **Measured** (WebKit via Playwright, iPad portrait 834x1194 and iPhone portrait 393x852, every animation frame from document start; `claudedocs/research/2026-12-09-toggle-pop/`):
  - First load, library at about 35 ms: the pop starts at 360 to 417 ms, one `toggle-pop` animationstart, scale 0 to 1.174 (the 1.18 keyframe, sampled between frames) and settling to 1, opacity 1, offset size 544x73 (iPad) and 369x64 (iPhone) the whole time, the dock rect one value.
  - Library delayed 1.5 s: hidden until the library arrived (1541 ms), the pop at 1918 to 1938 ms (about 380 ms after: two frames, 250 ms and the draw), then as above.
  - Library blocked: the toggle appears at once with the error panel, one plain fade (`fade-in`), no pop.
  - Library hanging (never answers): the plain fade at 2998 ms (iPad) and 3010 ms (iPhone).
  - Calm reload: no `data-pop`, no animation, visible from the first frame. A plain reload pops again (one `toggle-pop`). A tab switch afterwards: 0 `toggle-pop` (the oval's own jelly and the posters' entrance are the existing motion).
  - Backdrop blur: the 11-frame strip (`pop-frames-*.jpg`, speed slowed 8x) shows the blur following the rounded pill through the whole scale, no square box and no flicker, so the pill itself is animated (no inner wrapper needed).
- **Steady geometry (#48) is intact:** `scale` is an individual paint-time property; `offsetWidth`, `offsetHeight` and the dock rect never changed, and the static `--tp` calc is untouched.
- **Not tested:** real touch, the sound (no audio unlock in this harness: the wiring is unit tested), real iOS Safari timing of the first paint (the 3 s are measured from navigation start).
- Tests: "toggle pop (#49)" in `tests/lib.test.mjs` (the pure decision; the head script against it; the CSS rules and keyframes; app.js wiring). Motion spec row 39, H26 and the demo row 39.

## The notch's bottom corners as round as the buttons (5.18.0, #50)

Owner, 2026-12-09: "the bottom corner radii of the notch should be larger--matching more closely that of the buttons themselves."

- **The buttons' radius is 40 px at every size**: the sort control (a fully rounded pill, computed `border-radius: 999px`) and the search button (a circle) are both `--sb` = 80 px tall, so their effective radius is half of that, 40 px (measured: 40 at 393x852, 834x1194, 1180x820 and 844x390).
- **The notch's bottom corners, before then after:** 26 then 40 px on the gap notch (iPad portrait and landscape, iPhone landscape); on the phone's full-width row (iPhone portrait) the bottom corners were 28 and are 40 (its top corners stay 28). Read from the notch's clip-path (`A26 26` then `A40 40`) and the row's computed border-radius.
- **One source.** CSS has `--nr: calc(var(--sb) / 2)` (the phone row uses it); `notchRadius(sr, br)` in `web/lib.js` is half the corner buttons' real height, the default radius of `notchPath` (the `NOTCH_RADIUS` constant, 26, is gone; `app.js` passes no radius). Change `--sb` and the notch follows. The cap: never more than half the visible notch (from the strip's lower edge to the bottom, 53 px at 114), never more than half the notch's width, and never reaching up into the scoops (the arcs end at the controls' centre line). The corner stays inside the one clipped path, so there is no seam at 1x, 2x or 3x; the tangent scoops and the thin strip are unchanged.
- **Clear of the curve** (px, from the measured rects and the tile radius 14): the triangle's lowest ink corner 10.7 px; the last recent on the phone row (4 recents, 16.7 px from the right wall) 5.7 px; the worst case of a full gap notch, a tile at exactly the right padding (`NOTCH_PAD` 16), 5.4 px (tested). The phone row's right padding went 8 to 16 px (`ROW_PAD_R`) so a full row keeps the same clearance; the iPhone portrait row still fits 4 recents (room 264 to 256 px, 4 need 255.3). The 80% fade and the playback bars sit inside the tiles, which are inside the shape.
- **Not changed:** the long-press pop at 1.12 can touch the curve at the extreme corner tile (the shape clips it, as before).
- Method: Playwright WebKit at four viewports, `claudedocs/research/2026-12-09-notch-corners/` (`corners.mjs`, before and after JSON, 3x crops of each bottom corner next to the neighbouring button: left before, left after, right before, right after). Test: "notch bottom corners (#50)" in `tests/lib.test.mjs` (the radius equals the button radius, follows a size change, one source in CSS and JS, the cap, the clearances).

## Tilt, shake and random play (5.19.0, #38)

The posters lean a few degrees as the iPad is tipped, and a shake plays a surprise. Both are OFF until a grown-up turns them on in the Grown-ups sheet (`#grownups`: Wobble: Off, Tilt, Tilt and shake). Nothing a sensor reports is ever logged, stored or sent; two small state objects are replaced on every sample.

**HTTPS is required.** Browsers give motion sensors to a secure page only. The Pi serves the app at `https://kidsmedia.local` (local CA, #39: the iPad must trust it); plain `http://192.168.68.54` gets no readings. `motionCapable` (secure context and both event types) gates everything: without it the Wobble buttons are disabled and the sheet says "Wobble needs https (open https://kidsmedia.local)." `localhost` counts as secure (used for testing). **iOS permission:** `DeviceOrientationEvent.requestPermission()` and `DeviceMotionEvent.requestPermission()` are called inside the tap on Tilt or Tilt and shake; if the grown-up says no, the level goes back to Off and the sheet points to Settings, Safari, Motion and Orientation Access. iOS forgets the answer when the page closes: with the level on, the first tap of a visit asks again from that tap (never on its own).

- **Tilt** (`tiltStep`, pure): the lean is the device's angle relative to a slowly following rest angle (`TILT_REST_RATE`), times `TILT_GAIN` 0.15, clamped to `TILT_MAX_DEG` 4, then low-passed with `TILT_SMOOTH` 0.2 (0.15 to 0.25 is calm without lag); `orientAxes` maps beta and gamma to screen axes for the four `screen.orientation.angle` values. `app.js` writes `--wx` (roll) and `--wy` (front-back) on `#grid` from one animation loop that runs only while `tiltAllowed` (mode on, `--mv` above 0, not hidden, not playing, search, a menu or the sheet closed) and removes the variables otherwise. CSS: `html[data-wobble] #grid .card .poster { rotate: ...; translate: ... }` with the individual properties, scaled by `--mv` (reduced motion is no lean); nothing on the notch, the strip, the page or any fixed layer.
- **Shake** (`shakeMagnitude`, `shakeStep`, `shakeAllowed`, pure): a peak is a reading of at least `SHAKE_MS2` 25 m/s2 (gravity removed); `SHAKE_PEAKS` 3 within `SHAKE_WINDOW_MS` 800 make a shake; readings closer than 80 ms are one swing; then a `SHAKE_COOLDOWN_MS` 10 s cooldown; never in Off or Tilt mode, during playback, with search, a menu or the sheet open, while hidden, or within `SHAKE_TOUCH_QUIET_MS` 1.5 s of a touch.
- **What a shake plays** (`shakeTarget`, pure): one title uniformly at random out of every movie and show (a show counts once, however many episodes), never the one just played or picked (`S.lastRand`, set when a player opens too), then a random episode other than the last one, or one of a movie's files; started at 0. The sound is `playShake` from the shake pool (`shakePick`, never the same clip twice). It opens through the ordinary player route (`location.hash = playHash(path); route()`: a new `<video>` with autoplay). **If iOS refuses a play that no tap started**, the player shows the existing big pulsing Play button, which is the fallback; a pre-unlocked persistent video was judged untestable without a device and is not built.
- **Tuning** (`?motion=debug`, also shows the sound read-out `#sfxdbg` at the bottom): `#mdbg` at the top shows mode, beta, gamma, the lean, the shake magnitude, the peak count (n/3), whether tilt and shake are allowed now, seconds since the last touch and since the last fire. Procedure on the iPad: open `https://kidsmedia.local/?motion=debug`, turn Wobble on, tip the iPad and watch the lean stay under 4 and settle; shake as hard as the child would and watch `mag`: if peaks never reach 3, lower `SHAKE_MS2` (25); if walking or a bump fires it, raise it or `SHAKE_PEAKS`; if the lean is too lively lower `TILT_GAIN` or `TILT_SMOOTH`. The overlay is `pointer-events: none` and writes nothing anywhere.
- **Verified** (WebKit via Playwright on localhost, constructed events with the same fields, `claudedocs/research/2026-12-09-wobble/`): the sheet shows the three levels and the note; choosing Tilt and shake turns `html[data-wobble]` on; a 60 degree tip leans the poster `rotate: 4deg`, `translate: 0px -6px` (the 4 degree clamp, no `transform`); opening search takes the lean away; three 32 m/s2 peaks 110 ms apart opened the player on a random title (video with autoplay); a second shake inside the cooldown or while playing did nothing; choosing Off removed the variables and the listeners; no console error. Pure tests: tilt, shake, random play and the wiring in `tests/lib.test.mjs`.
- **Needs the real device (not tested):** the real sensors and their units and sign conventions on the iPad, the iOS permission prompt and its persistence, whether an autoplayed `<video>` starts from a shake with no tap (iOS may show the big Play instead), the shake threshold against a child's real shake, tilt against a real hand, the Simulator trusting only localhost (so `https://kidsmedia.local` was not exercised), and the shake sound itself (no audio unlock in the harness).

## The Play triangle 15% to the right (5.20.0, #52)

Owner, 2026-12-09, after 5.18.0: "the play button in recents notch is now too far to the left. it needs to move to right by about 15%".

The base is the span from the notch's wall to the left edge of the first recent: `NOTCH_PLAY_SPAN` = 93 px at every size (16 + 45 + 32 in 5.15 to 5.19, and still 93 now, because only the triangle moves). The shift is `NOTCH_PLAY_SHIFT` = round(0.15 x 93) = 14 px, derived once in `web/lib.js`; `NOTCH_PLAY_WALL` = 16 + 14 and `NOTCH_PLAY_TILE` = 32 - 14 follow from it.

| size (WebKit via Playwright) | wall to triangle, before then after | triangle to first recent, before then after | recents (whole tiles), before then after |
|---|---|---|---|
| iPad portrait 834 | 16.5 then 30.5 px | 31.5 then 17.5 | 6 then 6 |
| iPad landscape 1180 | 16.5 then 30.5 | 31.5 then 17.5 | 11 then 11 |
| iPhone landscape 844 | 16.8 then 30.8 | 31.2 then 17.2 | 6 then 6 |
| iPhone portrait 393 (the full-width row) | 16 then 30 (by construction: the row's wall is its own edge) | 31.2 then 17.2 | 4 then 4 |

The gap between recents stays 14 px and the triangle-to-recent gap is now 17.2 to 17.5 px, never below 14 (tested; the shift was not stopped). The first recent starts at the same x as before (268 px on the iPad and the landscape phone, 107 px on the portrait phone). Unchanged: the glyph (45 px ink), the 72 px tap target (the button's margins change, its size does not), the centre-line residual (-0.5, -0.5, -0.33 px), the arcs, the corners and the tile counts. Method: `claudedocs/research/2026-12-09-notch-spacing/spacing.mjs`, `v52-before.json`, `v52-after.json` and before-over-after crops in `screenshots/v52-*`. Test: "notch triangle offset (#52)".

## The newest recents tile: gold ring and glow, and no top padding in the notch (5.21.0, #53)

Owner, 2026-12-09: "for most recently played item, give it a gold outline and gold glow effects--one that is more opaque and extends jusst a few pixels beyond the outline and then a more diffuse glow that exdtends somewhat further out and drops off gradually. the glow should somewhat extend beyond the notch limits. remove any top padding within the notch--only allow enough to show the limited glow of the gold-outlined most recent poster".

**What it is.** The first recents tile (the newest play, the one the notch's Play triangle plays; `isLatestTile(0)`, only index 0 gets the class `latest`) has a 3 px solid gold ring (`--sun`, `#ffd23f`, `LATEST_RING`) and three stacked `box-shadow` layers (`LATEST_GLOW` in `web/lib.js`, one source; `--latest-shadow` in `web/app.css` is `latestShadow()`, a test holds them equal):

| layer | blur | spread | alpha | reaches (spread + blur) |
|---|---|---|---|---|
| tight | 6 px | 4 px | .85 | 10 px |
| diffuse | 22 px | 8 px | .50 | 30 px |
| faint tail | 30 px | 6 px | .30 | 36 px |

A `box-shadow` blur is a gaussian (sigma = blur / 2), so each layer fades with no edge. Measured from a screenshot of the real stack (`profile.mjs`, 3x, gold alpha from the channel where gold and backdrop differ most): ring 3.00 px solid (9 device px); just past the ring's outer edge (3 px from the tile) alpha .74; at 10 px from the tile edge .29; at 20 px .09; at 30 px .004; none at 36. The same on black (.737, .290, .086), on white (.734, .292, .089), on the page purple (.736, .294, .086) and on a pale yellow (.733, .286, .095): the glow is plain alpha, so the numbers do not depend on what lies behind it. Banding: the stretched crop (`screenshots/profile-black-stretched.png`, levels 0 to 40%) shows a smooth fade, no band edge; the largest step between neighbouring device pixels is 12 levels of 255 at the ring's edge (9 on white). Over a bright poster the ring (gold on white is 1.4 : 1) stops being the strong part and the warm halo carries the highlight (`screenshots/profile-white-crop.png`); the newest tile still reads as lit.

**Why the glow is not on the tile in the gap notch.** The notch is one `clip-path` shape and would cut a shadow that spills outside it, and the owner wants it to spill over the notch, the top strip and the posters. So in the gap mode (iPad, phone landscape) the glow is `#nglow`, a fixed sibling of the notch in `index.html` (outside `#home` and `#strip`, no transform on any ancestor, no clip, no `overflow`, no `backdrop-filter`), `--z-nglow: 201`, above the top strip (`--z-band: 200`). It is above the strip on purpose: under it the strip would cut the glow along its lower edge, a hard line right where the glow is brightest. `app.js placeGlow` gives it the notch's own box, padding, gap and custom properties, with a spacer `<b>` where the Play button is and an `<i>` the size of the tile, so the same flex layout puts it on the tile to the sub-pixel (rect difference 0 px at rest). It paints no pixel inside the tile (an outer shadow is clipped to the outside of its box), has `pointer-events: none`, and an `aria-hidden` tag. The phone portrait row is not clipped, so there the tile's own shadow (`.strip[data-mode="row"] .mini.latest`) is used and there is no overlay.

**It follows the tile with no script running.** `app.css` mirrors the tile's state onto the glow with `:has()` on the state classes: the notch's drop and slide out (`notch-drop`, `notch-out`, the same origin `50% 0`), the tile's drop-in with its stagger (`.arrive`), the hold (shrink to .86 and the shake) and the pop (`minipop`). Every duration is a `--spd` token, the individual `rotate` composes with `scale`, and `--mv` (0 under reduced motion) removes the distance. The glow fades out while the long-press menu is open (`body.menu-open`: the menu card and its scrim lie below it), and where the notch is hidden (not Home, search open) or the grown-ups sheet is up. No pulse: a slow breathing of the outer glow was optional and is skipped (it would need a loop on a fixed layer over the page for no gain; `motion-spec.md` is unchanged).

**The notch's top padding.** The tiles sat centred on the controls: 18 px of black between the top strip's lower edge and the first tile. Now `NOTCH_TOP_INSET` = `latestReach(LATEST_GLOW[0])` = 10 px, the tight glow's own reach, so the ring and the tight glow sit inside the black and nothing more. The notch ends `NOTCH_BELOW` (8 px, as before) under the tiles but never above the controls' bottom edge (`notchGeometry`: `max(tileTop + tileH + 8, sr.bottom + NOTCH_EXTRA, cy + radius)`), so the bottom corners keep the buttons' radius (40 px, #50) and the scoops still end on the centre line. `NOTCH_EXTRA` is 0 (was 8) and `--nextra` is `0px`, so the page's first row moves up with it. The phone row keeps its 8 px top and bottom (its glow is not clipped, and 8 px already shows the ring and the tight glow fading out).

| size (WebKit via Playwright, `metrics.mjs`) | notch height | first tile top | band to first tile | first poster row top | playback bars (top to bottom) | recents shown (40 tiles offered) | Play triangle against the centre line |
|---|---|---|---|---|---|---|---|
| iPad portrait 834 | 114 then 106 | 26 then 18 | 18 then 10 | 527 then 519 | 90.4 to 100 then 82.4 to 92 | 6 then 6 | -0.5 then -0.5 px |
| iPad landscape 1180 | 114 then 106 | 26 then 18 | 18 then 10 | 473 then 465 | 90.4 to 100 then 82.4 to 92 | 11 then 11 | -0.5 then -0.5 |
| iPhone landscape 844 | 114 then 106 | 26 then 18 | 18 then 10 | 372 then 364 | 90.4 to 100 then 82.4 to 92 | 6 then 6 | -0.33 then -0.33 |
| iPhone portrait 393 (row) | 96 then 96 | 126 then 126 | 8 then 8 (inside the row) | 422.5 then 422.5 | 190.4 to 200 then 190.4 to 200 | 4 then 4 | not applicable (the row has no controls' line) |

The tile size, the bottom padding (8 px), the corners, the arcs, the 80% fade, the sort control and the search button are unchanged. The Play triangle stays on the controls' centre line (the sort icon, the search glass and the triangle share it, residual within 0.5 px), so its button now sits 8 px lower than the tile row's centre (`playDy`, `--play-dy`): the tile row rose 8 px, the triangle did not. That is the one visible trade of this change; say so if the triangle should follow the tiles instead.

**Verified** (WebKit via Playwright on localhost, seeded recents, `claudedocs/research/2026-12-09-notch-glow/`): `scrollWidth` equals the viewport width at all four sizes (393, 834, 1180, 844); `elementFromPoint` on the glow just outside the tile (left, above, right, below, 20 px below) returns the page, never `#nglow`, and the tile's centre returns the tile; no console errors; the glow's rect equals the tile's every frame of the drop-in at 1x speed (230 frames at the iPad, 237 at the phone: largest difference 0.08 and 0.05 px, no frame over 0.25 px; an earlier run had one frame at 0.89 px, in the fast part of the drop) and in a 20x slowed run (1808 frames, 0.12 px); through the hold and the pop 0.03 and 0.10 px (`hold.mjs`); the frame strip is `screenshots/drop-strip-ipad-portrait.png`; crops at 1x and 3x are `screenshots/v53-crop-*`.

**Needs the real device (not tested):** how the glow looks on the iPad's panel in daylight; a tap through the glow with a finger; iOS 26's colour sampling of the top bar with a glow painted over the top strip (the glow has no background and its tile sits below y = 8, but the sampler's rule is not published); `:has()` on Safari older than 15.4 (the glow then shows but does not mirror the drop-in, hold and pop). A rebuild of the recents inside the 1.9 s arrival (a state sync) restarts the tiles' drop-in but not the glow's, for that moment only.

## Secure mode from the iPad: the profile on the Pi, the /secure page, the grown-ups link (5.22.0, #54)

Owner, 2026-12-09: "could we run a shortcut from ipad to establish the security certicicate on it?" iOS lets a Shortcut open a profile download, but nothing finishes it for the owner: they must tap Install in Settings and switch on full trust under Settings, General, About, Certificate Trust Settings (only an MDM skips that). So the tooling guides and verifies. This section is parts 1 and 3 of #54 (the Pi side and the app link); the Shortcut (part 2) lives in `shortcuts/`.

- **The profile is served over plain http.** `web/ca/KidsMedia-Local-CA.mobileconfig` and `.crt` are copies of the `docs/` originals (the docs files stay the source; a test compares the SHA-256 of each pair and checks there is no `PRIVATE KEY` in them; `deploy.sh` is unchanged because it syncs `web/`). Both nginx sites (`rootfs/etc/nginx/sites-available/kidsmedia` and `kidsmedia-tls`, equal after `server_name`, a test and `verify/check-all.sh` hold that) have `location =` blocks: the profile as `application/x-apple-aspen-config`, the certificate as `application/x-x509-ca-cert`, both `Cache-Control: no-cache`, and no `Content-Disposition` (Safari must treat the profile as a profile, not save a file). `location = /secure` serves `/secure.html`. Plain http is on purpose: a device that does not trust the CA yet must be able to fetch it.
- **`/secure` (`web/secure.html`)** is standalone (nothing of the app is loaded, one inline script): title, one line on what it unlocks (tilt and shake, the magic camera later), the page's protocol and whether `DeviceMotionEvent.requestPermission` exists, then four numbered cards: Download (a plain `<a href>`, so Safari shows its own "trying to download a configuration profile" prompt), Install (Settings, Profile Downloaded, Install; "Not Signed" is expected), Switch on trust ("the step people miss"), and Check. Check calls `fetch('https://kidsmedia.local/healthz', { mode: 'no-cors' })` with an 8 s abort: the answer cannot be read from another address, but the request only completes when the iPad trusts the certificate (an untrusted one is a network error), so completing means a big green "Secure mode is on" and an error or a hang means a red "Not trusted yet: step 3?". Text 22 px or more, title 44 to 48 px, every target at least 64 px, rounded system font, no download.
- **The grown-ups link.** The `#grownups` sheet has one row, "Set up secure mode", a plain link to `/secure` in the same tab. It is only in that hidden sheet; no child screen points at `/secure` (tested).
- **Dev server.** `tools/dev-server.py` maps `.mobileconfig` and `.crt` to the same types and `/secure` to `secure.html`, so `tools/dev-live.sh` answers like nginx.

**Verified locally** (`claudedocs/research/2026-12-09-secure-mode/`): the real nginx site block (the port 80 file with the root and logs pointed at this repo) run with the Homebrew nginx: `nginx -t` ok, and `curl -I` shows the two types, `Cache-Control: no-cache`, no `Content-Disposition`, `/secure` 200 `text/html`; the dev server shows the same types. WebKit via Playwright at 393x852, 834x1194, 1180x820 and 844x390: no horizontal overflow, no console errors, smallest text 22 px, smallest target 64 px; Check with the https request refused shows the red text, answered shows the green text, never answered turns red after 8.0 s. Screenshots: `screenshots/secure-*.png`.

**Not tested (needs the iPad):** that Safari really shows the profile prompt from the plain link, "Not Signed", the trust switch, and that a real untrusted certificate makes the `no-cors` request fail (the stand-in here is a refused request). The nginx change must be applied on the Pi (back up, `nginx -t`, reload) before `/secure` and `/ca/` exist there.

### The three-up status row on /secure (5.23.0, #54)

Owner, 2026-12-09: "add a check for Camera permission as well as http(s), motion in the secure mode page. remove the message below secure mode page below title. we could also do a three-up status with icons for eeach permission needed?" (red, orange and green tiles: shield, motion, camera).

- The one line under the title is gone. Directly under the title, three equal tiles side by side at every size (iPhone portrait too): an inline SVG icon (64 px on phones, 72 px elsewhere, 4.5 stroke), a check, cross or exclamation badge on the icon, and the state word. Colour is the state (coral `#ff6b6b` red, amber `#ff8a3d` orange, mint `#4ee6c0` green, all at least 5.1 : 1 against the tile `#2c1a6b`), but the word and the badge shape carry it as well, so colour is never alone. Words of two parts break after the first (Motion / Unavailable).
- **One pure function**, `secureState()` in `web/secure-state.js` (no DOM, no globals; the page imports it with `?b=<build id>`, a test asserts every row of the table and the owner's three examples). Shield: green `https` when the page is a secure context, else red `http`. Motion: red `Motion Denied` when permission was denied; red `Motion Unavailable` when not secure, or no motion API, or (an API but nothing to ask and no data) no sensor; green `Motion On` when a `devicemotion` event with real data arrived or the permission was granted; orange `Motion Off` when secure and the iPad can ask. Camera: red `Camera Denied`, red `Camera Unavailable` (not secure or no `getUserMedia`), green `Camera On` (state granted), orange `Camera Off` (prompt, or the permissions query is missing: treated as prompt once secure). The Check card below still does the trust test.
- **Taps.** Orange Motion calls `DeviceMotionEvent.requestPermission()` (and `DeviceOrientationEvent.requestPermission()` when it exists) synchronously inside the tap, the iOS gesture rule. Orange Camera calls `getUserMedia({ video: { facingMode: 'user' }, audio: false })` inside the tap and stops every track of the stream at once; nothing is recorded, shown or sent, and the page says so while the camera tile is orange ("Only asks permission. Nothing is recorded."). A red tile shows one plain sentence under the row, one at a time (http: "Open this page at https://kidsmedia.local after step 3."; camera denied: "Settings > Safari > Camera, or the AA menu > Website Settings."; motion denied: "Close Safari, open this page again, then tap Motion."). The state is read again on the permission `onchange`, when the page becomes visible again (back from Settings) and every 2 s for 10 s after a tap; motion is listened for 1 s at load and then the listener is removed. A tile that changes does the app's spring pop (`cubic-bezier(.34, 1.81, .64, 1)`, 480 ms times `--spd`), off under reduced motion.
- Room is kept for a later full-width "Get the Shortcut" card between the status row and step 1 (a comment marks the place).

**Verified** (WebKit via Playwright at 393x852, 834x1194, 1180x820, 844x390, `claudedocs/research/2026-12-09-secure-mode/tiles.mjs`, STUBBED browser facts: `isSecureContext`, `requestPermission`, `permissions.query`, `getUserMedia`; a real iPad is the only real test): the three owner states (http: red, red, red; https untouched: green, orange, orange; all on: green, green, green), the three tiles on one row at every size and no word wider than its tile, no horizontal overflow, smallest text 22 px, smallest target 64 px, no console errors; tapping orange Motion asks once and turns green, tapping orange Camera calls `getUserMedia` once, stops both tracks and turns green, a red tap shows its sentence, the Check button still answers (red with the https request refused). Screenshots: `screenshots/tiles-*.jpg`. The words fit at 393 px wide and up; a 375 px iPhone SE would crowd "Unavailable" (not a target).

**Not tested (needs the iPad):** the real iOS prompts, that Safari reports the camera permission as `prompt` until asked (and what it reports after a denial), that motion events with data arrive after a grant, and the AA menu path in the denied sentence.


## One page, four cards, set up by itself (5.24.0, #54 v2)

Owner, 2026-12-09: "couldnt we make it more clever and streamlined by having four tiles: [Shortcut][Certificate][Motion][Camera] ... just end-to-end chain of user-approved actions requireing as few user-actions as possible", then "remove the vertical 1-n steps and instead rely on the the four-tile view ... full-screen ... tiled 2x2", "why not invoke the permission dialogue without requiring a web tap of the user?", "as we move through, we update the state of each tile to show progress to the user as everything possible is automated" and "use any combination of js, shortcut, on-device shortcut via ssh to pi etc". `/secure` is rebuilt; it replaces the numbered cards, the Check button and the "Do it by hand" steps of 5.22.0 and the three-up row of 5.23.0.

- **Layout.** The whole screen (no narrow column; page margin 16 to 20 px inside the safe areas), four cards in a 2x2 grid at every size: Shortcut | Certificate on top, Motion | Camera below. Each card is a big icon with a state badge, its name, the state word, one instruction line (empty when done) and, at the bottom, a full-width button (72 px high). Colours: red (unavailable or denied), orange (needed), mint green (done), lavender LOCKED (a padlock badge, dimmed), and WORKING (white spinner ring on the icon). Every state also has its own badge glyph and word, never colour alone.
- **Dependency.** Motion and Camera are LOCKED ("Finish the top row first", a caption, no button) until the Shortcut and the Certificate are both green and the page is on https. The Certificate card hops to https by itself (below).
- **One state function** (`secureState()` in `web/secure-state.js`, pure, table-tested): inputs are the facts (the Pi's answer, the Shortcut ping, the trust test, the secure context, the permissions, the phases of the automatic questions); output is the four cards `{ state, word, buttonLabel, buttonEnabled, instruction, action, secondary, current }`, `allSet` and the motion `strip`. `current` marks exactly one card, in the order Shortcut, Certificate, Camera, Motion: it carries a yellow ring; none when all four are green (a calm "All set" banner with the Home Screen line).
- **Shortcut card.** "Install Shortcut" is a plain link to `/ca/KidsMediaSetup.shortcut` (the copy of `shortcuts/KidsMediaSetup.shortcut`; a test compares the SHA-256; both nginx sites serve it as `application/vnd.apple.shortcut`, equal after `server_name`; `tools/dev-server.py` maps `.shortcut`). After the user returns it reads "Run Shortcut" (the x-callback ping), then inactive "Shortcut Installed" with a small "Recheck" link.
- **Certificate card.** The button is the sub-step, one at a time: "Download Profile", "Install Profile", "Trust Profile" (each runs the Shortcut mode `profile`, `settings`, `trust`; with no Shortcut: the plain profile link, then written steps). A small "Back a step" and "Check again" link sit under it. The trust test is the 5.22 `fetch('https://kidsmedia.local/healthz', { mode: 'no-cors' })` with an 8 s timeout, run on load, on `pageshow`, on `visibilitychange` and every 3 s while visible and not green. When it passes on http, the page goes to `https://kidsmedia.local/secure#setup=1&sc=<state>&cert=1` by itself (the two origins do not share storage, so the hash carries the Shortcut state, the setup flag and the finished certificate).
- **Motion and Camera are asked by the page, not by a button.** Only a page opened with `#setup=1` runs this (a plain visit never asks by surprise). The Camera question fires by itself (`getUserMedia({ video: { facingMode: 'user' }, audio: false })`, every track stopped at once, "Only asks permission. Nothing is recorded." stays on the card while the prompt is open). The Motion question needs a tap on iOS, so a big pulsing strip says "Tap anywhere to allow motion" and one capture-phase, passive `pointerup`/`touchend` listener on the document calls `requestPermission` inside that handler and removes itself. Fallbacks, the only cases with a button on these cards: the camera call refused within 150 ms with no change in the permission (a gesture is needed on that iOS) shows "Allow Camera"; a motion call refused (a missed tap) shows "Allow Motion". A plain visit shows both buttons.
- **The Pi tells the page what it saw.** A page cannot see an imported Shortcut or a downloaded profile; the Pi can. While setup is unfinished and the page is visible the page polls `GET /state/v1/setup/status` every 2 s (relative path, so the same on http and https) and parses `{ v: 1, shortcut, profile, trusted }` at the boundary. The Pi's answer wins: `shortcut` turns the Shortcut card green with no tap, `profile` moves the Certificate card to "Install Profile", `trusted` turns it green and starts the hop. Every "Download Profile" link points at `/state/v1/setup/profile` (the Pi records the download); an https load calls `/state/v1/setup/seen?step=trust` once. The poll stops when all four cards are green and when the page is hidden. A 404 (a box without the service) stops it and the page's own detection carries on; a poll that cannot be reached shows the card to act on as "Checking…" and never red.
- **Running the Shortcut from the page** follows the stopthemadness spike (`/Users/graham/Projects/stopthemadness/claudedocs/research/2026-12-06-shortcuts-roundtrip/findings.md`, `diagnostics/out/spike/shortcuts/roundtrip.mjs`), proven live on iOS: the page navigates to `shortcuts://x-callback-url/run-shortcut?name=...&input=text&text=...&x-success=<url>&x-error=<url>`; Shortcuts opens `x-success` with `?result=` or `x-error` with `?errorMessage=&errorCode=`. `buildShortcutUrl` turns every `+` into `%20` (the scheme does not read `+` as a space and a wrong name silently does nothing; a literal `+` stays `%2B`) and `parseReturn` reads the return, both in `secure-state.js` and unit-tested. A wrong or missing name also sends no error callback, so absence is decided by silence: `pendingPing` (with a time) goes into `sessionStorage` before the navigation; on return a `result=pong` means ready; no callback after the page has been visible for 1.5 s means missing (`pingDecision`, pure, tested). The round trip restarts this script, so state lives in `localStorage` and the return URL's hash, and the callback parameters are removed with `history.replaceState`. The return URL is `location.origin + '/secure'` (absolute, reachable from the iPad). The navigation happens inside the tap (Safari asks "Open in Shortcuts?" each time, so the first Run line says so). A non-Safari default browser swallows the scheme without a prompt; nothing is added for it.
- **Live progress.** Every card re-renders in place when its state changes (load, `pageshow`, `visibilitychange`, the 3 s trust poll, the 2 s status poll, permission change events, the callback). A card turning green plays the spring pop once (tokens; off under `prefers-reduced-motion`; only `transform` and `opacity` animate). On arrival by the hop the finished cards show at once and the two lower cards read "Checking…" for 0.7 s while the permissions are re-read.

**Not tested (needs the iPad):** whether `getUserMedia` prompts without a gesture on this iOS (the code detects a refusal within 150 ms with no permission change and shows its button), whether `pointerup` or `touchend` counts as the gesture for `requestPermission`, whether a tap on a dismissed dialog edge counts, whether `x-success` and `x-error` arrive in Safari, how often Safari asks to open Shortcuts, the `prefs:` deep links inside the Shortcut, and the real Pi service (stubbed in the browser tests; the Pi side is another commit).


## A smaller Play triangle in the notch (5.25.0, #55)

Owner, 2026-12-09: "reduce size of recent play button". No amount was given, so: 20% smaller, once, from one token. `NOTCH_PLAY_SHRINK` = 0.2 and `NOTCH_PLAY_ICON_BEFORE` = 68 in `web/lib.js` give `NOTCH_PLAY_ICON` = 54 px (the `.stplay svg` box in `web/app.css`, which a test ties to the token). The ink follows from it: 45 x 51 px before, 36 x 40.5 px after (model; measured on pixels 35.5 to 35.7 x 40.0, the edge test sits a little inside the anti-aliased rim). The stroke is in viewBox units, so it shrinks with the box (8.5 px to 6.75 px).

Kept, by construction and by measurement:

- **The left edge.** `NOTCH_PLAY_INK.left` is computed from the box (the button's default 6 px side padding, the glyph box centred in the 60 px between them when it fits and starting at the padding when it does not: 6.0 px at 68, 9.0 px at 54, plus the centroid shift and the stroke), so `playLayout()` moves the button's margin by the same amount: the ink's left edge stays `NOTCH_PLAY_WALL` = 30 px from the wall (30.5 measured before, 30.1 after on both iPads, 30.8 then 30.1 on the phone in landscape: 0.4 to 0.7 px, pixel quantisation at 2x and 3x). Only the right side moved in.
- **The recents.** `NOTCH_PLAY_SPAN` = 93 px is unchanged, so `NOTCH_PLAY_TILE`, the gap from the triangle to the first recent, is now what is left of the span (93 - 30 - 36 = 27 px, 18 before): it grew by the 9 px the triangle shrank, and the recents did not move (first recent at 268 px on both iPads and the landscape phone, 107 px in the phone portrait row; every recent's left edge is identical before and after). Whole tiles that fit: iPad portrait 6, iPad landscape 11, iPhone landscape 6, iPhone portrait 4, before and after.
- **The tap target.** Still the 72 px wide, tile-height (80 px) button (the check reads 72 x 80 at all four sizes); only the invisible padding grew.
- **The centre line.** The path's centroid is the middle of its box at any size (4.5, 19.5 and 12 average to 12), so the triangle, the sort icon, the arrow and the search glass still share one line: ink centroid minus the controls' centre line -0.5 px on both iPads and -0.33 px on the phone in landscape, before and after, all within 0.5 px (the portrait phone row has no notch centre line to compare; its ink centre is unchanged at 165.67).
- **Glow, notch geometry, hit rules:** unchanged. The triangle's lowest corner is further from the notch's bottom-left curve than before (a test).

Measured before and after (WebKit via Playwright, `claudedocs/research/2026-12-09-play-size/spacing.mjs`, the Simulator's recents profile seeded through the state service, `summary.json`; crops of the notch's left end at 3x in `screenshots/compare-3x-left-*.jpg`, before on the left):

| size | ink width x height, before then after (px) | wall to ink, before then after | ink to first recent, before then after | recents that fit |
|---|---|---|---|---|
| iPad portrait 834 | 45 x 51 then 35.5 x 40 | 30.5 then 30.1 | 17.5 then 27.4 | 6 then 6 |
| iPad landscape 1180 | 45 x 51 then 35.5 x 40 | 30.5 then 30.1 | 17.5 then 27.4 | 11 then 11 |
| iPhone landscape 844 | 45 x 50.7 then 35.7 x 40 | 30.8 then 30.1 | 17.2 then 27.2 | 6 then 6 |
| iPhone portrait 393 (full-width row) | 45 x 50.7 then 35.7 x 40 | by construction | 17.2 then 27.2 | 4 then 4 |

Build id 5.25.0. Not tested: the real iPad's rendering of the thinner stroke, and whether the owner finds 20% enough.


## /secure: four cards in one row on a wide screen (5.26.0, #56)

Owner, 2026-12-09: "fit secure mode buttons 4 across on horiz screens". In landscape (`@media (orientation: landscape)`: 1180x820 iPad, 844x390 phone) the four cards are one row of four equal columns (`repeat(4, minmax(0, 1fr))`) across the page width inside the safe areas; portrait is the 2x2 grid exactly as in 5.24.0. The card content and the bottom button are unchanged. Rules:

- **One baseline.** Where subgrid is supported (`@supports (grid-template-rows: subgrid)`; WebKit does), the cards span six shared rows (icon, name, state word, instruction, button, links) so every bottom button sits on one line however long the line above it is: the spread of the buttons' bottom edges is 0 px at both landscape sizes, in the locked, working, fallback, denied and all-green states. Without subgrid the cards are plain equal-height flex columns with the instruction growing, which pins the button to the card's bottom but not across cards.
- **Short phone.** At 844x390 the icon is 56 px (it is 64 to 80 px in portrait; never under 48), the state word 28 px, the name 24 px, the instruction line and the small links 22 px and the buttons 72 px. The four cards do not fit the 390 px height, so the page scrolls: 560 to 803 px tall depending on the state (the longest is the fallback state with a camera button and the strip), none of the minimums shrank. On the 1180x820 iPad the page fits (820 px, no scroll) in every state checked.
- **Nothing clipped.** No `overflow: hidden` anywhere; the current card's yellow ring (4 px) sits in the 12 px gap between cards, and its glow and the spring pop reach over the neighbours.
- **The strip.** "Tap anywhere to allow motion" is a normal block under the cards in both orientations (it was `position: sticky` over the content in 5.24.0, which could cover a fallback button on a short screen; measured: it overlaps no button or link in any state). On a tall phone portrait page it can be below the fold (the Motion card says "Tap anywhere on the page." too).

Measured with Playwright WebKit at the four sizes (`claudedocs/research/2026-12-09-secure-landscape/landscape.mjs`, `landscape-results.json`, `screenshots/`): one row in landscape (card widths 276 px on the iPad, 192 px on the phone; portrait 389 and 174.5 px in two rows), 0 horizontal overflow, 0 clipped text, smallest text 22 px, smallest target 64 px, 0 console errors, never more than one ringed card. A test (`secure page (#56...)`) pins the landscape rule, the subgrid block, the 56 px icon, the absence of `overflow: hidden` and of a positioned strip.

Not tested: a real iPad and iPhone in landscape (Safari's toolbars change the visual height), and the no-subgrid fallback in a browser that lacks it.

## /secure: no "tap anywhere" text (5.27.0, #57)

The owner asked: "remove tap anywhere text". Both are gone from `/secure`:

- The pulsing "Tap anywhere to allow motion" strip: the `#strip` element, the `.strip` and `@keyframes pulse` CSS, its reduced-motion rule and the two `render()` lines. `secureState()` no longer returns `strip`, and `STRIP_TEXT` is not exported.
- The "Tap anywhere on the page." line on the Motion card. While the question is armed the card's instruction is empty.

The behaviour is unchanged. `armMotion()` still registers the one-shot capture-phase `pointerup` and `touchend` listener, which removes itself and calls `requestPermission` inside the tap. Any tap on the page still asks for motion; nothing says so.

The cue left is the Motion card: it is the current card, it has the ring, and its word is now "Waiting for a tap…" (it was "Waiting for you…", which could be read as waiting for the camera or the Pi). The Camera card keeps "Only asks permission. Nothing is recorded."

Checked in WebKit at 393x852, 834x1194, 1180x820 and 844x390 across 11 states (43 runs): 0 text nodes or attributes containing "tap anywhere", no `#strip` or `.strip`, 0 console errors. Three taps on an empty margin call `requestPermission` once, and a plain visit without `#setup=1` arms nothing (0 calls). Evidence: `claudedocs/research/2026-12-09-secure-no-tap-text/`.

## The Shortcut is one word: KidsMediaSetup (5.28.0, #54)

The owner's iPad test (2026-12-09): "the flow does not work because a) the names mismatch shortcut with hyphens/spaces b) shortcut errors and says add parameters". iOS names an imported Shortcut after its file name, so three strings must be the same: the file `web/ca/KidsMediaSetup.shortcut` (served at `/ca/KidsMediaSetup.shortcut`), `SHORTCUT_NAME` in `web/secure-state.js`, and the `name=` in the `shortcuts://x-callback-url/run-shortcut` URL. All three are `KidsMediaSetup`, with no space or hyphen, so `%20` and `+` no longer matter (the `%20` rule and its test stay). The file is a byte copy of `shortcuts/KidsMediaSetup.shortcut` (the test compares SHA-256). Both nginx sites serve it with the same headers, and no location for the old name is left. No visible page text names the Shortcut, so none changed. Problem (b) is in the Shortcut itself and was fixed by the Shortcut agent in `d01991f`.

## /secure: compact cards, and the buttons do the checking (5.29.0, #58)

The owner (2026-12-09): "the secure page cards are unusually tall ... buttons so far below. also we shouldnt need the 'recheck' and back a step/ check again links, right? start over also seems unneeded? just clicking the shortcut installed button should recheck/redownload the shortcut".

- **Compact cards.** `.cards` no longer fills the screen (it had `flex: 1`, rows `minmax(min-content, 1fr)` and a subgrid instruction row of `1fr`). Rows are `auto`, `align-items: start`, and `.ins` does not grow, so each card is its own content plus padding and the button follows its text. An empty instruction takes no room (`.ins:empty`). Measured in WebKit at 393x852, 834x1194, 1180x820 and 844x390 across 9 states (31 runs, 66 cards with a button): the gap between the last text line and the button is 6.8 to 8.8 px, never above 24. Portrait is still 2x2 and landscape is still four across.
- **Trade-off, stated plainly.** The shared button line from #56 (subgrid) is gone. It needed one shared instruction row, and in a mixed state (Shortcut green next to Certificate orange) that put 70 to 210 px between a short text and its button. Cards in one row now have different heights when their texts differ, and their buttons sit at different heights.
- **Removed.** The small links (Recheck, Already installed? Check, Back a step, Check again), the Start over footer and `secondary` on every card. No saved step needs a manual reset. `#reset=1` in the address clears what the page saved (a debugging flag with no button).
- **Shortcut card.** Not detected: "Install Shortcut", a download of `/ca/KidsMediaSetup.shortcut`. After that tap the card reads "Run Shortcut" until a ping answers, and for 30 minutes at most (`addedFresh`, `ADDED_MS` in `secure-state.js`): a saved tap with no time, or an older one, proves nothing about a Shortcut that may since have been deleted, so the card offers the download again. Detected (the page's own ping answered, or the Pi saw the Shortcut): "Shortcut Installed", green, still tappable. A tap runs the Shortcut in `ping` mode with the x-callback back to this page and re-verifies; the card reads "Checking…" while it is out. No answer within the existing 1.5 s of visibility after returning: the page records `missing`, and the card drops to "Install Shortcut" again. The Pi's status is history, so it no longer keeps the card green after a ping found nothing: `ready` ignores `server.shortcut` while `shortcutState` is `missing`, and the poll only promotes `unknown` to `ready`.
- **Certificate card.** One button, label by live state: "Install Certificate" (profile not downloaded yet; the Pi's `profile: true` or a saved download tap moves it on), then "Open Settings to Trust" (downloaded, not trusted; it opens Settings through the Shortcut, first the install page, then the trust page). Without the Shortcut there is nothing to open Settings, so the same step reads "Check Certificate". Trust is still found by the 3 s probe. No back step.
- **Shorter lines**, so cards stay small: "Tap Install, then Add Shortcut.", "Tap Install, enter your passcode, Install, Done.", "Trust Settings > KidsMedia Local CA > on."
- **Kept.** #57 (no "tap anywhere" text; the one-shot tap listener) and four across in landscape.
- **Evidence:** `claudedocs/research/2026-12-09-secure-compact/` (`compact.mjs`, `results.jsonl`, `screenshots/`). Tests: the #58 pair at the end of `tests/lib.test.mjs`.

## /secure redesign: each card is an icon, a label and one button (5.30.0, #59)

The owner (2026-12-09), after the 5.29.0 deploy: "the compact cards are, frankly, terrible. the entire design of the secure mode page is lacking compared to the great work done on the main app. each should be only: icon, label, Button with explicit action/implicit status e.g. Install Shortcut is an action that implies a status of not having a shortcut/needing a shortcut to continue."

- **A card holds three things.** A large icon (a rounded tile, 101 to 210 px wide, with a check, cross or lock badge only for done, blocked or waiting), a one-word label (Shortcut, Certificate, Camera, Motion) and one button. No state word, no instruction line, no hint, no small print. `secureState()` cards are now `{ state, buttonLabel, buttonEnabled, action, current }`; `word`, `instruction` and the `HINT_*` and `NOTE_*` strings are gone, and `BTN` and `LABELS` hold the words.
- **The button is the state.** Install Shortcut / Run Shortcut (added, not yet answered) / Shortcut Installed; Install Certificate / Trust Certificate / Certificate Trusted; Allow Camera / Camera Allowed; Allow Motion / Motion Allowed. Done is green and calm, a step that must wait shows its action on a dimmed, disabled button, and a working step is the same word with a spinner (`aria-busy`). A blocked permission reads Camera Blocked or Motion Blocked, and a device with no sensor reads No Motion or No Camera. The card to act on keeps the gold ring.
- **Unchanged behaviour:** the Pi status poll (now silent while it works; a poll that cannot be reached puts a spinner on the card to act on), the automatic camera prompt, the one-tap motion capture with no on-screen hint (#57, the Motion button spins while the tap is awaited and does nothing itself), the conditional Shortcut Installed button (a tap runs the ping and re-verifies; a silent ping drops it to Install Shortcut), no secondary links and no Start over (#58), `#reset=1`, the all-set banner. Order is the order they are done in: Shortcut, Certificate, Camera, Motion.
- **Look: the main app's.** The page copies the app's tokens (it loads no stylesheet): colours (`--bg`, `--bg2`, `--sun`, `--mint`, `--coral`, the `--c` glow behind the page), the type scale (`--fs-body`, bold rounded `ui-rounded`), the half-speed motion tokens (`--spd: 2`, `--mv`, `--dur-press`, `--dur-release`, `--dur-pop`, `--dur-spin`, `--dur-card`, `--stagger-card`, the three spring curves), the primary yellow button (as `.resume`, with its sun glow), the press squash (`--sx`/`--sy`, fast down, slow spring back), the gold ring (`--latest-shadow`), the entrance (`card-in`, staggered) and a completion pop shaped like `minipop`. Back is the app's round arrow. A test compares the copied values with `web/app.css`.
- **Layout.** 2x2 in portrait and four across in landscape, the group centred, the cards large (portrait cards share the screen; landscape cards are 250 to 560 px tall). A phone on its side keeps the room with a smaller title.
- **Dropped on purpose.** A denied permission shows only Camera Blocked or Motion Blocked: the where-to-fix hints (Settings > Safari ...) are no longer on the page, because the brief says no hint text on a card.
- **Evidence:** `claudedocs/research/2026-12-09-secure-redesign/` (`redesign.mjs`, `before.mjs`, `results.jsonl`, `screenshots/` for 5.30.0 and `before/` for 5.29.0 at the same names: nothing done, Shortcut done, Shortcut and Certificate done, all done, working).

## The Shortcut card is green only after a fresh pong (5.31.0, #60)

Owner on 5.30.0: "it shows shortcut installed but i dont have it installed". Cause: three kinds of history counted as proof (the Pi's `shortcut:true`, saved to storage as `saved.sc = 'ready'`; `sv.shortcut` in `secure-state.js`; the `#sc=ready` hop value). The Pi sets that fact when ANY Shortcut run phones home, including a deleted Shortcut or the old `KidsMedia-Secure-Setup`.

- **Green (Shortcut Installed) only from a pong this page asked for.** The page notes a ping (sessionStorage `pendingPing`, plus `km.secure.pingAt` in localStorage, because Shortcuts may hand back to a new Safari tab). A `?result=pong` is believed only with a ping on record no older than `PING_STALE_MS`; it is stored as `saved.sc = 'ready'` with `saved.at` = the time of the answer.
- **30 minutes.** `shortcutStateOf({sc, at, now})` returns `ready` only while `shortcutFresh(at, now)` (`SHORTCUT_FRESH_MS` = 30 min; an untimed, stale or future value is `unknown`). The certificate action and the unlock of the lower row use that fresh answer only.
- **The Pi's fact only chooses the button.** `server.shortcut` is never written to storage. With no fresh answer: Pi saw a run (and no ping just came back silent) gives **Run Shortcut** (a tap pings); otherwise **Install Shortcut**. A silent ping stores `missing` and drops to Install Shortcut even when the Pi remembers a run. Run Shortcut is one more word in `BTN.shortcut`; the card is still an icon, a label and one button.
- **The hop carries the answer with its time**: `#setup=1&sc=ready&sct=<ms>&cert=1` (`hopFragment`); a stale or missing answer travels as `sc=unknown`. The https page restores it with `parseHop`, which ignores an untimed, stale or malformed `sc=`.
- **All set** is unchanged: after a fresh pong with the other three green, `allSet` is true, polling stops and the Add-to-Home-Screen line shows; a stale answer is not all set.
- **Tests:** 191 in `tests/lib.test.mjs`. **Evidence:** `claudedocs/research/2026-12-09-shortcut-fresh/` (WebKit, four sizes, five scenes).
- **Only a real iPad can confirm:** the Shortcuts round trip (and that a new tab is handed the answer), and the 30-minute behaviour in real use.

## /secure: bare icons (5.32.0, #61)

Owner: "remove the outline around the icons and just have the icons on the secure cards!" The rounded tile behind each icon (fill, inset ring, glow and 30% corner radius) is gone from `.ico`; the icon is its line drawing alone, in the card's state colour. The `.ico` box keeps its size (`--ic`), so the card and button layout do not move; the drawing now fills that box (`width/height: 100%`, it was 66%) with a stroke of 3 (it was 3.4), so the icon is about 1.5 times bigger. The check, cross and padlock badges, the working spinner on the button and the gold ring around the current card are unchanged. Test: "secure page (#61, 5.32.0)" in `tests/lib.test.mjs` (192 tests). Evidence: `claudedocs/research/2026-12-09-secure-bare-icons/` (iPad and iPhone, portrait and landscape; nothing done, Shortcut done, all done).

## /secure: centred icons, and gold only on the card to act on (5.33.0, #62)

Owner on 5.32.0: "secure page icons should be positioned based on their current state not on a future state with a checkmark! shortcut icon and certificate icon are terribly off-center! also only one card should use gold at a time--the one that can be acted on!"

- **Centred glyphs.** The 5.32.0 artwork was drawn off-centre to leave room for the badge. Measured in WebKit (the drawn glyph's bounding-box centre against the card's centre line for x, and the icon box for y), the worst before-offsets at iPad portrait were Shortcut -10.95 px x and -13.13 px y, Certificate -8.75 px x and +2.19 px y, Camera -2.19 px y, Motion 0.63 px x and -1.72 px y (iPhone: Shortcut -6.15 and -7.37). After: at most 0.02 px, for all four icons, all states (no badge, padlock, check, cross, working), at iPad and iPhone in portrait and landscape. Each glyph is now its own `<g class="gl">` drawn centred on 24,24 in the 48 viewBox; the badge is a separate `<g class="badge">` overlay at the lower right that never moves the glyph (`results-before.jsonl` against `results.jsonl`).
- **One gold card.** `secureState` marks `current` on the first of Shortcut, Certificate, Camera, Motion that is not finished. Finished = green, or red (Camera Blocked, No Camera, Motion Blocked, No Motion: ended for good, so a blocked sensor does not hold back the next). Every other unfinished card gets `dim: true`: dimmed (`data-dim="1"`), its action word kept, its button disabled (`buttonEnabled: false`, action none), a padlock badge, no gold. Only the current card has the gold ring and the yellow button. The card `state` is unchanged (orange, working, locked), so the automatic camera and motion flow still reads it.
- **What the strict order changes.** The Certificate button is dead until the Shortcut is green: the 5.30.0 routes "Install Certificate as a plain link" and "Trust Certificate as a check" without a Shortcut answer are no longer reachable by a tap (the Pi still notices a downloaded profile, and the 3 s https probe still turns the Certificate green by itself). While the camera is asking, the Motion card is dim; the one-tap motion capture (#57) is armed as before when the camera finishes, and when the camera needs a tap the capture is still armed behind the dim Motion card.
- **Evidence:** `claudedocs/research/2026-12-09-secure-centre-gold/` (`centre.mjs`, `results.jsonl`, `results-before.jsonl`, `screenshots/` after and `screenshots/before/`: nothing done, Shortcut done, Shortcut and Certificate done, Camera blocked, all done, and three more). Tests: 194.

## /secure: the button sits snug in the card (5.34.0, #63)

Owner: "card bottom-padding should be lessened as well as corner radius on buttons to make them better fit within bottom of card".

- **Even inset.** The card has three tokens: `--r` (card radius), `--in` (the inset) and `--pt` (top padding). The padding is `var(--pt) var(--in) var(--in)`, so the button has the same gap on the left, right and bottom. The button sits at the bottom of the card (`margin-top: auto`); the icon takes the free space above it. The landscape rules set `--pt` and `--in` instead of their own padding.
- **Nested corners.** The button radius is `calc(var(--r) - var(--in))`, so its curve runs parallel to the card's bottom corners with an even gap; it is no longer a 999px pill.
- **Measured in WebKit (gaps left / right / bottom; button radius against card radius minus inset), before then after:** iPhone portrait 9.42 / 9.42 / 25.55, pill 999, card 28, to 9.42 / 9.42 / 9.42, 18.57 (card 28 - 9.42 = 18.58). iPad portrait 20.02 / 20.02 / 34, to 20.02 all round, 21.68 (41.7 - 20.02). iPad landscape 16.52 / 16.52 / 55.52, to 16.52 all round, 27.48 (44 - 16.52). iPhone landscape 10 / 10 / 12, to 10 all round, 32.2 (42.2 - 10). Icon, label and button heights are unchanged; a portrait card is shorter by the bottom padding it gave up (iPhone 331 to 315, iPad 476 to 462).
- **Evidence:** `claudedocs/research/2026-12-09-secure-snug-button/` (`snug.mjs`, `results-before.jsonl`, `results.jsonl`, screenshots after and `before/`: nothing done, all done, camera blocked). Test: "secure page (#63, 5.34.0)" (195 tests).

## The Pi confirms the Shortcut ran; no confirmation means it is not installed (5.35.0, #64)

Owner: "if the shortcut doesnt run and confirm to pi it has run after it has been clicked we could surmise that the shortcut is not installed!"

- **Evidence is the Pi.** `GET /state/v1/setup/status` returns `at.shortcut` (Pi-clock ms, `null` if never; `docs/state-api.md`). The Shortcut phones home as its first action, so a run that starts is always recorded.
- **On a tap of Run Shortcut** the page keeps a baseline (`at.shortcut` from the last good status read; one more read is started inside the tap, and until the page goes away the baseline follows the Pi), fires `shortcuts://`, and polls the status once a second (also when the tab comes back). `at.shortcut !== baseline` and a number: the Shortcut ran, the card is green with the same 30 minutes as a pong (`shortcutRunDecision` in `secure-state.js`). A pong from the callback stays the fast path; either turns it green.
- **No change** after the page has been visible 4 s since it came back (never later than 10 s after the tap) means not installed: the card drops to Install Shortcut (a tap on it downloads the Shortcut, as before; nothing is downloaded by itself). This replaces the 1.5 s silence rule (`PING_VISIBLE_MS`), which the page no longer uses; `pingDecision` still reads the callbacks.
- **`!==`, not `>`**: the Pi has no battery clock, its time can jump. A `null` after a number (the Pi forgot) is not a run. History from before the tap is the baseline and never counts.
- **No verdict from silence we cannot trust:** no "not installed" while the page never went away (the Open-in-Shortcuts prompt may be up), before a status read has finished since the page came back, or without a baseline. A box with no setup service (404) has only the pong and time.
- **A new Safari tab** (Shortcuts may hand back to another tab) has no `sessionStorage`: the tap and its baseline are also in `localStorage` (`km.secure.pingAt`, `{t, base, bs}`), so a Pi change still turns the card green there.
- **Ready is written in three places** now: a pong, the timed hop value, and this Pi change; the Pi's `shortcut:true` history is still never saved (#60).
- **Evidence:** `claudedocs/research/2026-12-09-shortcut-pi-confirm/` (`confirm.mjs`, `results.jsonl`, screenshots): eight cases at four sizes with a stubbed status route. Tests: 198.
- **Only a real iPad can confirm:** that the real Shortcut's first action registers on the Pi before the page returns, the timing of 4 s against a real Shortcuts launch (a slow launch that outlasts 10 s with the page visible would read as not installed), and the new-tab hand-back.

## The Camera and Motion buttons always answer a tap (5.37.0, #66)

Owner, 2026-12-10, on a real device: "the camera and motion permissions do not seem to fire when clicked? the back-and-forth with the shortcut and settings more or less works".

- **Cause 1, proven (the state machine pinned both cards).** After the hop the page asked the camera by itself, outside a tap, and chained `askCamera().then(armMotion, armMotion)`. A `getUserMedia` call that never settles (what iOS can do without a tap) left `cameraPhase` at `'prompting'` (card `working`, button disabled) and `motionPhase` at `'wait'` (button disabled, the tap listener never armed). WebKit with a never-settling stub on 5.35.0: at 4 s the Camera card was `working`, not live; Motion not live; a touch tap on either made no call (`results-before.jsonl`).
- **Cause 2, code path proven, device effect not provable here.** The one-shot motion capture called `DeviceMotionEvent.requestPermission` from `pointerup`; a stub that records the event type saw `motion:pointerup` on 5.35.0. That iOS refuses it there is the issue's lead, not something WebKit on a Mac can show; it now uses `touchend` and `click`.
- **Fixes.** (1) Camera and Motion are live in every phase except granted, denied and no hardware, once Shortcut and Certificate are green on https: `secureState` keeps their buttons enabled (an `ask` action) even when the card is dim. (2) The automatic camera call has a 3 s timer (`CAMERA_WAIT_MS`): no answer means `cameraPhase = 'gesture'`, a plain live button with the ring; a late answer still updates the card. (3) Motion no longer waits on the camera promise: `startSetup` calls `askCamera()` and `armMotion()` independently, and the `wait` motion phase is gone. (4) The one-shot capture is on `touchend` and `click`, never `pointerup`. (5) A tap while a call is open does not stack a second call, and re-asks if the open one is over 3 s old (`ASK_OPEN_MS`, `camOpenAt`, `motionOpenAt`).
- **A conflict with #62, decided in favour of #66.** The strict order dims Motion while Camera is next; #66 says no card is dead. Motion stays dim and not gold (one gold card is unchanged), but its button is live. The disabled-while-dim rule now applies to the top row and to the lower row before it opens.
- **Evidence:** `claudedocs/research/2026-12-10-secure-permission-taps/` (`taps.mjs`, `results-before.jsonl` from 5.35.0, `results.jsonl`, screenshots): camera never answers, motion refused once, motion never answers, granted, denied; four sizes, touch taps. Tests: 201.
- **Only a real iPad can confirm:** that the prompts now show, that `touchend` or `click` is accepted for the motion call, and what a camera call without a tap does on that iOS.

## The recents Play triangle is higher; the magnifier is smaller, up and left (5.38.0, #65)

Owner, 2026-12-10: "move the recents play button higher, reduce size of magnifying glass symbol and move up and to the left."

- **Play triangle: the line that moved.** Until 5.37 the triangle sat on the controls' centre line (#44), the line the sort and search glyphs share. In the gap notch (iPad both ways, iPhone landscape) that put it 8 px lower than the posters. Now it sits on the poster row's centre: `notchGeometry().playDy` is 0 (`--play-dy` in `app.js`). Measured in WebKit (triangle centroid): against the controls' line -0.5 px before, -8.5 px after; against the poster row +7.5 px before, -0.5 px after (iPad portrait and landscape, iPhone landscape). The row notch under the controls (iPhone portrait) already had it on the posters (-0.5 px both times) and does not change. The triangle's size, its 72 by 80 px tap target, the notch and the recents did not change.
- **Magnifier.** It is 20% smaller, once (54 to 43 px, `SEARCH_GLYPH` in `lib.js`; the stroke scales with the viewBox). The ring is the heavy end, so the ring is what is placed: its centre is 8 px left and 7 px up of the middle of the 80 px button (it was 4.73 left and 3.08 up), by one `translate` in `app.css`. Open and closed are the same element and measured the same (-8 and -7 px). The button, the open bar and the tap target did not change.
- **Evidence:** `claudedocs/research/2026-12-10-recents-play-and-search/` (`glyphs.mjs`, `glyphs-before.json`, `glyphs-after.json`, screenshots before and after at iPad and iPhone, portrait and landscape; the ring crops). Test: "#65 (5.38.0)" in `tests/lib.test.mjs`.
- **Only a real iPad can confirm:** the look (is 8 left and 7 up enough, is 80% small enough) and the Play triangle's new place against the posters on the device's own status-bar offset.

## Random on a show page (5.39.0, #67)

Owner, 2026-12-10: "for show detail pages, add a Random button with a dice icon to play a random episode from the current view eg if on season 1 the dice rolls and picks a season 1 show to play."

- **Where.** In the show page's action row, beside the big PLAY (`.srow` in `app.css`; the same size, look and press feel as the movie page's Restart). When no episode is unfinished the PLAY is hidden and Random fills the row.
- **The pool is the current view.** `randomPool(show, active)` in `lib.js` is exactly the episodes the page lists: no season chip on = the whole show; one or more on = those seasons. The sort does not change it. `randomLabel` names it for VoiceOver and the tooltip ("Random, Season 1").
- **The pick.** The existing `pickRandomEpisode` (uniform, never the last pick twice in a row, a pool of one plays that one) with the pool as its fourth argument, and the per-show last-pick memory. It plays from 0 at once through the ordinary player route, with the existing `menu-choose` sound; no new asset.
- **Empty show.** The button dims and has no `href` (`aria-disabled`).
- **Layout.** Portrait (phone or iPad): PLAY over Random, each the full width of the info column, because the column is only the room beside the poster and the PLAY line is long. Landscape: one row; `min-width: 0` lets the PLAY line ellipsize instead of pushing Random off the screen (the first run showed it clipped at the right edge on iPhone landscape; the driver now checks `rndInView`).
- **Evidence:** `claudedocs/research/2026-12-10-show-random/` (`random.mjs`, `results.json`, screenshots at iPhone and iPad, portrait and landscape, with all seasons, Season 1 on, and a show with no unfinished episode). Tests: "#67 ..." in `tests/lib.test.mjs`.
- **Only a real iPad can confirm:** the look of the stacked buttons, and that the roll feels instant on the Pi's player route.

## The magnifier nudged: two smidges down, three right (5.39.1, #71)

Owner, 2026-12-10: "now the magnifying glass is too far up and to the left. two smidges down and three to the right for it".

- **The smidge.** One smidge is 2 px at the 43 px glyph, and scales with it (2/43 of the glyph's size). It is a number now: `SEARCH_GLYPH.smidge` in `lib.js` and `--smidge` in `app.css`. The next nudge is one number: say how many smidges.
- **The move.** 3 smidges right (6 px) and 2 down (4 px), added to 5.38's place by `--nudge-x: 3; --nudge-y: 2` on `#searchBtn`. The closed button and the open bar share that one offset, because the glyph is one element in both. The ring (the heavy end) was 8 px left and 7 px up of the button's centre; it is now 2 px left and 3 px up.
- **Only the glyph moved.** The 80 px button, its ring and gold outline, the open bar and the Play triangle are where they were; the evidence test compares their boxes before and after.
- **Ring centre against the button centre, measured in WebKit** (dx, dy in px, left and up negative), at iPhone portrait, iPad portrait, iPad landscape and iPhone landscape: before -8, -7 in all four, closed and open; after -2, -3 in all four, closed and open.
- **Evidence:** `claudedocs/research/2026-12-10-magnifier-nudge/` (`glyphs.mjs`, `glyphs-before.json`, `glyphs-after.json`, screenshots). Tests: "#71 ..." in `tests/lib.test.mjs`.
- **Only a real iPad can confirm:** whether 2 left and 3 up is the middle the owner means.

## Favorites stay at show level: no heart on an episode card (5.40.0, #68)

Owner, 2026-12-10: "conflict: favorites are at show level not episode level. clicking heart on one episode hearts all episodes. this is incongruous. how can we fix?"

- **Cause.** The episode card built its heart from the show record (`heartBtn(rec, 'epheart')`), and `heartBtn` syncs every `.heart` with that key. One tap on any episode toggled the show and filled every episode's heart. The model (the Favorites row, the shake pool, the favorite-tap Random: all show and movie level) was right; the episode heart was the mistake.
- **Fix.** The episode card has no heart. Its lower right keeps AirPlay, 56 px, in the same corner (6 px from the card's right and bottom edges, measured). The one heart on a show page, and on a movie page, is the one at the end of the title (`titleWithHeart`). Nothing else toggles a favorite.
- **Data.** No migration and no change to `favKey`, `/state` or the Favorites row: a favorite saved before this change shows filled (tested on a saved `fav:show:s-bluey`).
- **A small side effect.** Where AirPlay is not offered (not Safari) a card has no corner button, so it no longer keeps 48 px of room for one (`.ep:not(:has(.epair:not([hidden])))`; older engines keep the room).
- **Per-episode favorites are not built.** If wanted later they need a different icon (not the heart) and their own list.
- **Evidence:** `claudedocs/research/2026-12-10-favorites-show-level/` (`hearts.mjs`, `results.json`: one `.heart` and no `.epheart` on 149 cards at all four sizes; the Favorites row 3, then 2 after the title heart is tapped off, then 3 again; screenshots). Tests: "#68 ..." in `tests/lib.test.mjs`.
- **Only a real iPad can confirm:** the card's lower-right balance with one button, on a device that offers AirPlay.


## Every page opens at the top; the movie page fits the screen (5.40.1, #75)

Owner, 2026-12-10: "movie detail pages seem to shift layout on scroll--this should not happen. make sure that pages load at top of screen. it seems we load lower down in some cases? yes when going BACK to scrolling index e.g. show detail or homepage but not when going forward to a movie detail page or show page", and "(preferably movie detail pages wouldn't scroll at all!)"

- **Part A: every arrival is at scrollY 0.** Measured before: Back to Home landed where Home had been left (500 after 500), and closing the player put the show page back at 700 and the movie page at 4, 115 or 93. Causes: `S.homeY` (saved on leaving Home, restored on Back), `S.lockY` (the offset the page had when playback began, restored on close), and WebKit's own history scroll restoration. All three are gone: `S.homeY` and `S.lockY` are deleted; `history.scrollRestoration = 'manual'` is set in `route()` on every route (the mode belongs to each history entry, and WebKit gives a new entry `auto`: setting it once at boot was not enough, found by measurement); the player's lock still keeps the page still behind the video but is let go at 0. After: forward to a movie, forward to a show, Back to Home from each, close the player from a show and from a movie: 0 at all four sizes. Pull-to-refresh and the in-page season and sort filters are untouched (a filter tap keeps the list where it is). **To give Back its old place again** it is one assignment each way in `route()`: save `S.homeY = scrollY` when leaving Home, and `scrollTo(0, S.homeY)` where the Home branch now calls `scrollTo(0, 0)`.
- **Part C: the movie page is exactly one small viewport tall.** `#movie.page` is `100svh` (never dvh), a flex column in portrait: the poster takes the height left under the title, facts and action row, 2:3, never cropped (capped to the column width on a narrow screen); in landscape the two columns of #22 and #26, the info column as tall as the poster. A movie with several files lists the other files in `.alts`: one compact row each (the file's name, ellipsized, then its Play button), and only that list scrolls, inside its own box, with `overscroll-behavior: contain`. The movie view turns the page's rubber band off (`overscroll-behavior: none` on the root while `data-view="movie"`), the #37 touch guards are untouched.
- **Numbers, document `scrollHeight` against `innerHeight`** (before / after, px; WebKit emulation, safe areas 0):

| size | one file | four files | innerHeight | poster height, one file |
|---|---|---|---|---|
| iphone-portrait | 856 / 852 | 1317 / 852 | 852 | 426 to 457.8 |
| ipad-portrait | 1194 / 1194 | 1447 / 1194 | 1194 | 597 to 797.7 |
| ipad-landscape | 935 / 820 | 1014 / 820 | 820 | 778.8 to 778.8 |
| iphone-landscape | 483 / 390 | 767 / 390 | 390 | 352 to 352 |

- **No movie in the library has more than one file** (116 of 116 have one), so the four-file case is a synthetic movie (Aladdin with three extra paths, injected into `library.json` by the driver). A very small phone on its side needs no narrower poster than before: it is 234.7 px wide (352 tall), the same as 5.40.0; the info column holds the title, facts and Play, and the list of other files scrolls inside what is left.
- **Part B: the shift.** The causes read from the code: the movie poster's width in landscape (`--mpw`) and its height in portrait came from `100dvh` / `40dvh`, which change while Safari's toolbar collapses on a scroll, and so did everything that flowed from them; `.page` also had `min-height: 100dvh`. Poster sizes (movie and show) now come from `svh`, the small viewport, which does not change while a toolbar collapses, and the movie page has no `min-height` that follows the toolbar. Images already carry `aspect-ratio` boxes (`.hero` 2 / 3, `.shot` 16 / 9), so a late image moves no text. **What the emulation cannot show:** Playwright's WebKit makes `svh`, `dvh` and `lvh` equal (the driver's probe: 932, 932, 932), so a viewport-height change mid-scroll moves the poster in both builds there; the proof is that the sizing rules contain no `dvh` (tested), that the movie page cannot scroll at all, and the units' definition. Only a real iPad or iPhone in Safari with its toolbar can confirm there is no shift left.
- **Evidence:** `claudedocs/research/2026-12-10-movie-fit-and-top/` (`movie.mjs`, `results-before.json`, `results-after.json`, screenshots of the movie page, one file and four files, at the four sizes). Tests: "#75 ..." in `tests/lib.test.mjs`.
- **Only a real iPad can confirm:** that a toolbar collapse no longer moves anything, and the look of the list of other files (its names are cut short on a phone: the files of one movie share a long prefix).
- **Show page and Home.** The show page's portrait poster used `min(40dvh, 112vw)` too and is now `svh`; Home has no box sized from `dvh` (the `dvh` left in `app.css` is the body's `min-height`, a background fill that moves nothing, the page `min-height` on the other pages, and the grown-ups sheet's max height).


## The show page's header lies between the centres of Back and Search (5.41.0, #69)

Owner, 2026-12-10: "for show detail page, the left/right margins for the header area should be increased to lie at midsection of the back/search buttons"

- **Reading (taken, not asked).** The header block (poster, title block, facts, action row) has its left edge on the horizontal centre of the Back button and its right edge on the centre of the Search button. The two buttons and the episode list do not move; the movie page and Home do not change.
- **Derived, not copied.** `--hdr-l` and `--hdr-r` in `app.css` are `--edgeL` (or `--edgeR`) plus half of `--sb` (the buttons' own inset and size) minus `--lead` (the page column's inset), applied as `.showhead`'s side margins. A button change moves the header with it. The right margin is negative where the page column is narrower than the screen (iPad landscape).
- **Measured in WebKit (px).** The edges are exact at all four sizes (0.00 px from each centre):

| size | Back centre | Search centre | header left | header right | list (left to right) | column beside the poster |
|---|---|---|---|---|---|---|
| iphone-portrait | 54 | 339 | 14 to 54 | 369 to 339 | 24 to 369 (unchanged) | 182 to 161 |
| ipad-portrait | 54 | 780 | 14 to 54 | 794 to 780 | 40 to 794 (unchanged) | 421 to 367 |
| ipad-landscape | 54 | 1126 | 14 to 54 | 1100 to 1126 | 80 to 1100 (unchanged) | 794 to 780 |
| iphone-landscape | 54 | 790 | 14 to 54 | 804 to 790 | 40 to 804 (unchanged) | 579 to 525 |

- **The one adaptation: a phone in portrait.** The header there is only 285 px wide, and a poster at 40vw left the column beside it 112 px, too narrow for PLAY (the text ran one letter a line). On a phone in portrait the poster takes 38% of the header (108 px wide, it was 157) and Play and Random tighten (`@media (orientation: portrait) and (max-width: 520px)`), which leaves the column 161 px, 21 px narrower than before. If the smaller phone poster is wrong, the other reading is to apply the margins only from 600 px up (one media query on `--hdr-l` and `--hdr-r`).
- **A long title** wraps inside the narrower header and widens nothing on the page at any size (`overflowX` 0). On the phone a title whose last word plus the heart is wider than the column (that pair is one nowrap unit, #27) still pokes 44 px past the column inside the header (23 px before this change); it was never clipped.
- **The list stays wider than the header**, as asked; in the screenshots it reads as a tight header over a full-width list. It looks acceptable at iPad; on the phone the poster is small.
- **Evidence:** `claudedocs/research/2026-12-10-show-header-margins/` (`header.mjs`, `results-before.json`, `results-after.json`, screenshots before and after with a thin pink guide at each button centre). Tests: "#69 ..." in `tests/lib.test.mjs`.
- **Only a real iPad can confirm:** whether the header reads right between the button centres, and whether the smaller phone poster is acceptable.


## Portrait show page: the text beside the poster starts at the poster's top (5.41.1, #77)

Owner, 2026-12-10: "show detail pages in vertical orientation should vertical-align the text, button etc alongside the poster image in header rather than middle align"

- **Cause.** In portrait `.showinfo` had `padding-top: calc(var(--sb) + 4px)` so the column cleared the search button, which left the stack hanging about 90 px below the poster's top. That rule is gone.
- **Build (portrait only).** The title's cap-height top is level with the poster's top. The line box has leading and the font's ascent above the capitals; in this font that gap is 0.2 em (measured from the canvas font metrics at 34 to 62 px: 0.195 to 0.207 em), so the title is pulled up by `margin-top: -.2em`. The heart's 64 px box had stretched the first line on a phone (cap top 10 px lower than on an iPad), so on this page its vertical margins cancel the excess (`margin-block: calc((1em - var(--hbox)) / 2)`; the 64 px tap box and its place are unchanged).
- **The search button** is cleared the way landscape does it: `padding-right` on the title, half the button plus 8 px (the header now ends on the button's centre, #69), so the title's text stops 8 px short of the button and a long title wraps inside. The action row starts 8 px below the button's bottom edge: the title block is at least as tall as the button, so a short title leaves a gap under it, never a button under the search circle. Top aligned only: no stretching, centring or spreading; the stack is taller than the poster in portrait, so the page continues below as before.
- **Measured in WebKit (px).** Poster top, the title's cap top, the distance from poster top to cap top, the block's bottom against the poster's bottom, and the action row against the search button's bottom:

| size | poster top | cap top | poster top minus cap top | block bottom minus poster bottom | action row minus search bottom |
|---|---|---|---|---|---|
| iphone-portrait | 26 | 127.25 to 26.08 | -101.25 to -0.08 | 627.25 to 561.25 | 74 to 8 |
| ipad-portrait | 26 | 122.58 to 26.25 | -96.58 to -0.25 | 225.86 to 150.7 | 83.16 to 8 |
| ipad-landscape | 26 | 40.61 to 40.61 | -14.61 to -14.61 | -160.7 to -160.7 | 67.91 to 67.91 |
| iphone-landscape | 26 | 39.2 to 39.2 | -13.2 to -13.2 | -25.98 to -25.98 | 36.52 to 36.52 |

- **Landscape did not change** (the cap top, the block bottom and the action row are identical before and after); there the title sits 13 to 15 px below the poster's top (the wrapping flex centres its rows), which is the look the owner can judge. The alternative the owner may prefer (title at the top, the buttons level with the poster's bottom) is one rule change: in the portrait block, give `.showinfo` a `min-height` of the poster's height and `justify-content: space-between`.
- **Evidence:** `claudedocs/research/2026-12-10-show-header-top/` (`top.mjs`, `results-before.json`, `results-after.json`, screenshots before and after at the four sizes). Tests: "#77 ..." in `tests/lib.test.mjs`.
- **Only a real iPad can confirm:** whether the optical alignment (cap top, not line top) reads right.

## The WebKit harnesses run silent (`claudedocs/research/_harness/quiet.mjs`)

Owner, 2026-12-10: "sounds continue to play from long-running tests? its super weird and annoying". The Playwright harnesses load the real app, so its UI sounds (Web Audio, `web/sfx.js`) came out of the Mac's speakers. `quiet(context)` is one shared init script for every harness: a connect to an `AudioDestinationNode` does nothing and returns its target (the graph, `start()` and spies still work), `HTMLMediaElement.play` mutes and zeroes the volume first, new media elements start muted, and `speechSynthesis.speak` is a no-op. It sets `window.__quiet = true`; the helper reads it back on every page load and exits with code 97 if it is missing, and `quietStats(page)` reports what was swallowed. The app's own sound code and its pref are untouched, and nothing touches the Mac's volume. `_harness/check-quiet.mjs` proves it: it taps the footer toggle and a heart, and fails unless the wrapper is active and swallowed at least one sound (measured: 19 speaker connections swallowed, active true). Every harness of 2026-12-10 calls `quiet()`; older ones should do the same when they are next run.

## Show page: the score is plain text at the start of the facts line, not a pill (5.42.0, #76)

Owner, 2026-12-10: "de-emphasize the score on show pages by removing its pill treatment and instead showing inline before 3 seasons 149 episodes/8 min, year, rating for header/individual videos."

- **Build.** The show header's score and Rotten Tomatoes pills row (`.chips`) is gone. The values lead the facts line: `9.2 - 3 seasons - 149 episodes`, and with a Rotten Tomatoes value `9.2 - 94% - 3 seasons - 149 episodes` (the library has none for shows today: 0 of 13 carry `rt`, so that line is only exercised with a synthetic show in the harness). Each episode row's pill is gone; its score leads the meta line: `7.8 - 7 min - 2018 - TV-G`. A show or an episode without a score shows the line as it was, with no stray separator (`factGroups` drops empty parts before it joins them).
- **One helper for both.** `scoreParts(score, rt)` (`web/lib.js`) returns the lead values as `{ text, label, lead }`; `factGroups(parts)` groups them; `factNodes(parts)` (`web/app.js`) draws them. The inline piece is a `<span class="score" aria-label="Score 9.2 out of 10">` (Rotten Tomatoes: `Rotten Tomatoes 94 percent`), so a screen reader still says it. `.score` has no rule of its own: colour, weight and size are the line's (measured equal: `rgb(214, 207, 255)`, 800, 22 px in a header and 20 px in a row; background transparent, padding 0).
- **Glyph or bare number: bare.** The brief allowed a star before the number. I tried it (`★ 9.2`, and the tomato for Rotten Tomatoes) and chose bare numbers, as the owner's own example lines are. Reason, measured: the star costs about 22 px, and in a 2-column episode tile on a 393 px iPhone in portrait (text column 130 px) `★ 7.8 - 7 min -` is 138 px wide, so the score broke off and stood alone on a line (`★ 7.8 -`, then `7 min -`). Without the star the pair is 116 px and fits. The tomato is a coloured emoji, which a "de-emphasised" line should not carry. `scoreParts` in `web/lib.js` returns bare numbers; the movie page's own `★ 8.4` / `🍅 92%` text comes from `scoreText` and `rtText`.
- **No orphan score, no wrapping inside a piece.** The score and the part after it are one `.grp` (`display: inline-block; max-width: 100%`) of `.nw` pieces, so they stay on a line together; every piece carries its trailing ` -`, so a line never starts with a dash. When the pair is wider than the whole column it wraps inside the group at its own separator, never inside a piece: on the iPhone in portrait the header column is 161 px and `9.2 - 3 seasons -` does not fit, so the header there reads `9.2 -` / `3 seasons -` / `149 episodes` (three lines; with the old pill it was two lines plus the pill row). That is the one place the pair does not stay on one line.
- **Landscape.** The removed chips row had shared the facts line's flex row and kept the action row (PLAY, Random, seasons, sort) below it. `.showinfo .meta` now takes `flex: 1 1 100%`, so it keeps its own row (without it the PLAY button moved up beside the line on an iPad, found in the first screenshots).
- **Unchanged, by the brief.** The movie page (its chips end the facts line, #26), search results, Home, and the grid's sort-by-score line (`app.js` `applySort`, still `★ 8.4  🍅 92%`). **The movie page and the show page now differ**: a movie shows `★ 8.4` as a yellow chip at the end of its line, a show shows `9.2` as plain text at the start. The owner can decide whether to make them match.
- **Measured in WebKit (px, `real` = the library's Bluey, score only).** Pills in the header 1 to 0; pills in the episode rows 149 to 0; the header's facts line 55 to 82.5 high on the iPhone in portrait (two lines to three, the pill row is gone), 83.4 to 83.4 iPad portrait, 37.5 and 27.5 unchanged in landscape; the whole info column 723.7 to 703.2 (iPhone portrait), 651.1 to 600.9 (iPad portrait), 237.5 to 233.2 (iPad landscape), 252.5 to 243.5 (iPhone landscape). No piece of the line reaches past its column or its tile's padding (0 px at all four sizes, header and rows), the page does not widen (`overflowX` 0). In an iPad-landscape tile the meta line is now two lines (`7.8 - 7 min - 2018 -` / `TV-G`) where it was one; the pill above it, about 34 px, is gone, so the tile is not taller.
- **Evidence:** `claudedocs/research/2026-12-10-show-score-inline/` (`score.mjs`, `results-before.json`, `results-after.json`, screenshots before and after of the header at the four sizes for three libraries, and of the episode rows). Tests: "#76 ..." in `tests/lib.test.mjs`.
- **Only a real iPad or iPhone can confirm:** whether the bare number reads as a score without its star, and whether the three-line header on a phone in portrait is acceptable.

## Sort button polish: arrow heights, solid star, white on the teal, the pop-out on the toggle's glass (5.43.0, #70)

Owner, 2026-12-10: "for sort button, up arrow needs to be somewhat higher. down arrow can be a touch lower. use solid star rather than outline" and "use white text on the teal background, for the dropdown menu use the same background as from the tv shows/.movies toggle", then "removing a bit of padding to left and right of sort arrow to better balance with icon (in addition to the other slight tweaks I requested e.g. up arrow being a bit higher)".

- **Arrow heights.** Judged by the arrowhead's optical centre (the chevron, y 5 to 12 of the 24 box, so its centre is y 8.5; the box centre is y 12), not by the box. `GLYPH_SHIFT.arrowAsc` (`web/lib.js`) goes from +1.86 to **-0.7** px and `arrowDesc` from -1.86 to **-0.8** px (the two named values to change; the CSS carries them, a #44 test ties the two). That is the up arrow 2.56 px higher and the down arrow 1.06 px lower. The two arrows were symmetric, 3.97 px off the centre line; now the up arrowhead is 6.53 px above it and the down arrowhead 5.03 px below it.
- **Arrow offsets from the button's centre line (px, WebKit, negative = above).** The same at all four sizes for the Home corner control (it is 80 px high everywhere):

| control, state | box centre before to after | arrowhead centre before to after |
|---|---|---|
| Home, ascending (up arrow), book and star | +1.86 to -0.7 | -3.97 to -6.53 |
| Home, descending (down arrow), book and star | -1.86 to -0.8 | +3.97 to +5.03 |
| show page inline (72 px), up | +1.86 to -0.7 | -3.97 to -6.53 |
| show page inline (72 px), down | -1.86 to -0.8 | +3.97 to +5.03 |
| show page inline, phone on its side (64 px, glyph 36), up | +1.86 to -0.7 | -3.39 to -5.95 |
| show page inline, phone on its side, down | -1.86 to -0.8 | +3.39 to +4.45 |

- **Height and width.** The height does not change (80, 72 and 64 px). The width does, because of the padding trim below: Home 143 to **139** px, inline 131 to 127.78 px, phone-on-its-side inline 117 to 114.19 px. The `translate` property moves the glyph only, never the layout.
- **The arrow cell's padding (the owner's comment).** `--atrim: calc(var(--go) / 10)` comes off BOTH sides of the arrow's cell: left `calc(var(--gg) + .5px - var(--atrim))`, right `calc(var(--go) - var(--atrim))`. Home: left 10.5 to 8.5 px, right 20 to 18 px (the label cell stays 20 and 9.5). Ink distances (px; the glyph's ink from its path box plus half the stroke):

| Home control, 80 px | icon ink to divider | divider to arrow ink | left end to icon ink | arrow ink to right end |
|---|---|---|---|---|
| book (A-Z), before | 16.5 | 15.83 | 25.33 | 25.33 |
| book (A-Z), after | 16.5 | 13.83 | 25.33 | 23.33 |
| star (Score), before | 12.17 | 15.83 | 22.67 | 25.33 |
| star (Score), after | 12.17 | 13.83 | 22.67 | 23.33 |

  Why this much: the star and the calendar have wider ink than the arrow, so before the trim the arrow looked loose (15.83 against 12.17 for the star). After it the star side is 1.66 px apart and its two outer gaps 0.66 px apart; the book, which had been equal, is now 2.67 px closer on the arrow side. The inline control follows in proportion (arrow cell 8.5/16 to 6.9/14.4).
- **Solid star.** `ICONS.star` has the class `solid` (`svg.solid { fill: currentColor; }`): filled and still stroked with round joins, so it keeps the weight and size of the outline glyphs beside it (a `fill` class with no stroke would draw it 3.6 units smaller). It is the Score mode in the button and in the pop-out row. The star is used nowhere else in the app (`SORT_ICON` is its only use), so no outline star is left in the sort UI. Measured: the star's computed `fill` is white in both places and was `none`.
- **White on the teal.** The closed button's glyphs, its divider and the pop-out's option text, icons and tick are white; the divider is `rgba(255,255,255,.35)` (it was the brown at .28). The teal is `var(--mint)`, `#4ee6c0`, unchanged.
- **Contrast of white on the teal: 1.57:1, under the 3:1 that large bold UI needs. I did not change the teal.** The same applies to the selected pop-out row (white 30 px bold on the teal), which the owner asked to keep. For the owner to choose: the same hue and saturation darkened to **#18a884** gives 3.01:1, or to **#138669** gives 4.52:1 (a test checks both numbers). The brown ink it replaces was 10.72:1.
- **The pop-out on the toggle's glass, one source.** `:root` holds `--glass-bg` (the black to `#1c1c1e` gradient at 80%), `--glass-blur` (`blur(14px)`) and `--glass-shadow` (`0 8px 28px rgba(0,0,0,.5), 0 0 0 2px rgba(255,255,255,.16)`, the soft shadow and the thin ring). `.toggle` and `.smenu` read only those; the gradient is written once in the stylesheet (a test counts it). The pop-out's backdrop filter is the same `-webkit-` and unprefixed pair. Computed in WebKit the pop-out's `background-image`, `backdrop-filter` and `box-shadow` equal the toggle's, string for string, at all four sizes, for the Home pop-out (A-Z and Score selected) and the show page's. The pop-out's size and corner radius did not change (243.94 x 228 px, 39 px; items 72 px, 2.88 px apart) and the selected row keeps the teal with white text.
- **Not changed:** other pages, the toggle itself, the search button.
- **Evidence:** `claudedocs/research/2026-12-10-sort-button-polish/` (`sort.mjs`, `results-before.json`, `results-after.json`, screenshots of the closed button in both directions for A-Z and Score, and the open pop-out, Home and show page, at the four sizes, before and after). Tests: "#70 ..." in `tests/lib.test.mjs`; the #34, #42, #44 and #45 tests were updated to the new numbers.
- **Only a real iPad or iPhone can confirm:** whether the arrow now reads as centred to the eye, whether the glass pop-out blurs what is beneath it the way the footer toggle does on the device, and whether white on the light teal is legible enough.


## Play triangles: 20% of their width further left, 15% bigger (5.44.0, #78)

Owner, 2026-12-10: every play triangle is shifted by 20% of its own width (left is optically right: the broad base heavy at the left) and made generally bigger inside its container.

- **One path, one named value.** `web/lib.js` holds `PLAY_SHIFT = 0.2`, `PLAY_GROW = 0.15`, `PLAY_GLYPH` and `playPath()`. The icon table in `web/app.js` is `play: ['fill', playPath()]`, so every `icon('play')` (show Play row, movie Play, "Play this one", the episode overlay, the recents notch, the tile menu, the player's big play) draws `M4.4 4.5v15l13-7.5z`: 2.6 units, 20% of the 13-unit width, left of the old `M7 4.5v15l13-7.5z`. Pause and every other icon are unchanged.
- **Growth, in each container's CSS:** `.resume svg` 40 to 46 px, `.mplay svg` 36 to 41 px, `.alt svg` 1em to 1.15em, `.playicon svg` and `.bigplay svg` 52% to 60%, the tile menu's Play row 32 to 37 px (`svg[data-g="play"]`, with a -2.5px margin so the label stays where it was). Tap targets are unchanged (the notch button is still 72 px wide; the rows and circles are at least 64 px).
- **The recents notch keeps its drawn place.** Its triangle grows 54 to 62 px but its drawn left edge stays 22.875 px from the button's edge (`NOTCH_PLAY_INK_KEPT`), where #65 and #71 approved it: the glyph's box moves right by `NOTCH_PLAY_TRANSLATE` (9.38 px, `.stplay svg translate`), which cancels the shift. Only the right side grew (ink 36 x 40.5 to 41.33 x 46.5). Measured in WebKit: ink left 22.88 before, 22.87 after.
- **App icons.** `tools/make-icon.py` has `TRI_GROW = 1.15` and `TRI_SHIFT = 0.2` (a further 20% of the triangle's own width left of the #34 position); the four PNGs and `web/favicon.svg` are regenerated from it (the maskable safe-zone assertion still holds), and the icon links and manifest carry `?v=5.44`.
- **Known and unchanged:** the show page's Play row on a 393 px phone breaks the episode label mid-word ("Hospita / l - 4:24 / in" before, one letter fewer per line now); the icon is 6 px wider, the text column 6 px narrower.
- **Evidence:** `claudedocs/research/2026-12-10-play-icons/` (`play.mjs`, `results-before.json` at four sizes, `results-after.json` at iPad and iPhone portrait, screenshots).
- **Only a real iPad or iPhone can confirm:** whether the shifted triangle reads as centred in the circles and the tile menu row, and how the home-screen icon looks at 180 px after the version bump re-fetches it.

## /secure: less room above, cards as tall as their content, the rest left free (5.46.0, #79)

Owner, 2026-12-10 (cut off after "Only show toast messages in", completed in #80): reduce the top padding so the cards are shorter overall and room is left on the page.

- **What changed (`web/secure.html`):** `main` starts at the top (`justify-content: flex-start`; it centred the content in the screen before, which put 61 to 124 px of empty space above the header); `.cards` has `grid-auto-rows: auto; flex: none` (the rows were `minmax(min-content, 1fr)` in a `flex: 0 1 min(100%, 980px)` box, which stretched them toward the screen height); the landscape card lost its `min-height: clamp(250px, 56dvh, 560px)` floor. The safe-area inset in the body padding stays.
- **Unchanged:** the 2x2 and 4-across grids and their gaps, the one gold card, the bare icons, the button heights (76 to 104 px portrait, 72 to 100 px landscape) and text (22 px or more), card order, states, texts, prompts and the setup chain. No toast is built here (#80).
- **Measured in WebKit, nothing done / Shortcut done (before to after):** the first card row starts at 143.3 to 98 px (iPhone portrait), 165.8 to 105.7 (iPad portrait), 232.4 to 124 (iPad landscape), 111.7 to 93.9 (iPhone landscape); the header's own top went from 61.3 / 76.1 / 132.4 / 25.7 px to 16 / 16 / 24 / 8 px. That is about two thirds of today's gap above the cards, not half: the header (68 px) plus its gap is a floor. Card height: unchanged in portrait (314.8 iPhone, 461.5 iPad: they were already content-sized there), 459.2 to 384.4 px on iPad landscape, 240.6 px on iPhone landscape (as before). Free height under the cards: 65.3 to 110.5 (iPhone portrait), 80.1 to 140.3 (iPad portrait), 128.4 to 311.6 (iPad landscape), 37.8 to 55.5 (iPhone landscape, where the page may still scroll as before).
- **Fixed in 5.47.0 (#80):** with all four cards done, the "All set" section above the cards took about 140 px and scrolled the page by about 20 px on iPad portrait; it is a toast now, and the Back button's 80 px row (below) moved the first card row to 116 (iPhone portrait), 122.7 (iPad portrait), 124 (iPad landscape) and 114.9 px (iPhone landscape), leaving 92.5, 123.2, 311.6 and 34.5 px free under the cards in every state, with no scrolling at any of the four sizes.
- **Evidence:** `claudedocs/research/2026-12-10-secure-less-top/` (`secure.mjs`, `results-before.json`, `results-after.json`, screenshots for nothing done, Shortcut done and all done at four sizes).
- **Only a real iPad or iPhone can confirm:** how the page sits under the Safari toolbar and the home indicator with the real safe-area insets.

## /secure: messages are toasts in the title, and Back is where it is on every page (5.47.0, #80)

Owner, 2026-12-10, completing the cut-off sentence of #79: "show toast messages in the header area e.g. over secure mode title rather than adding an element. the back button should be placed where it is on other user-facing app pages".

- **One message place: the title.** `#done` is removed; `<h1 id="title" aria-live="polite" aria-atomic="true">` is the only message element. A toast replaces its text for 4 s (6 s for a line that tells a grown-up what to do), then "Secure mode" returns; the latest message wins and restarts the timer; the swap is a 220 ms (x `--spd`) crossfade, a plain swap under reduced motion. A toast keeps the title's weight, colour and place, but is smaller (24 to 36 px, the title is 40 to 80 px) so two or three lines fit the header's reserved 80 px.
- **Wording (short, no codes):** "All set. Add the app to the Home Screen" (once per arrival at all green; the old banner's line, without its host name), "Install the Shortcut first" and "Install the certificate first" (a tap on a card that cannot act), "Camera is blocked: Settings, Safari, Camera" and "Motion is blocked: Settings, Safari, Motion & Orientation" (on arrival at a refused permission, and on a tap of that card), "No camera on this device" and "No motion sensor on this device" (where the card says No Camera or No Motion). Nothing for progress; nothing from a timer.
- **Back button = the app's `.round.back`.** `web/secure.html` copies `--sat`, `--sal`, `--sb` (80 px), `--edgeL`, `--ctop` (26 px) and `--z-back` from `web/app.css`, and the rule's top, left, size, translucent purple, 3 px white ring and blur, plus the chevron and its press. A test fails if any value drifts. Measured in WebKit at all four sizes: the box is x 14, y 26, 80 x 80 on /secure and on the show page, identical. It still goes to `/` and keeps its aria-label. This page has no press sound (it loads no sound file); none was added.
- **Header.** The header is the Back button's row (80 px, exactly, so a toast never moves the cards) and sits above `main`; the title is left-aligned, starting 16 px right of the button (x 110).
- **Evidence:** `claudedocs/research/2026-12-10-secure-less-top/` (`toast.mjs`, `results-after80.json`, screenshots).
- **Only a real iPad or iPhone can confirm:** that VoiceOver reads each toast once, and how the 24 px three-line toast reads at arm's length on a phone.

## The player: one custom controls layer, the close X and AirPlay (#72, #73, #74, 5.48.0)

The player has no native controls on any device or start path. The full notes, with the measurements and what only a real device can confirm, are in [`claudedocs/research/2026-12-10-player-rework/NOTES.md`](../claudedocs/research/2026-12-10-player-rework/NOTES.md).

- **Close X (#72).** It is the Back button's twin: the same box (80 px), corner and glass as `.round.back`, from the same variables.
- **One stage, three layers (#73).** `.pstage` fills the viewport and holds the media video, an empty hidden camera slot and our controls, in that order on the `--z-pmedia`, `--z-pcam` and `--z-pctl` tokens. The camera slot is where magic mode (#51) will draw; it asks for nothing today.
- **Controls (#73).** A 120 px Play/Pause, a seek bar with a 64 px touch zone (applied when the finger lifts), elapsed and remaining time, Mute, AirPlay and the X. They hide after 3 s of play and a tap on the empty layer brings them back. `playsinline` is on for every device. Fullscreen is the stage's, never the video's (iPhone has no element fullscreen, so the stage's CSS fill is its fullscreen).
- **AirPlay (#74).** The picker has one call site, on the player's own visible video. A card's AirPlay opens the player at the saved place and opens the picker in the same tap. The hidden 2 px element is only a probe for "a target is around". `window.__kmAir` holds the route facts for a real-device check. A web page cannot turn on iPadOS Screen Mirroring; only Control Center can.

## The show page header, the toggle and the search outline (#81, #82, 5.49.0)

The full notes, with the widths per size, the list of every place gold is used and what only a real device can confirm, are in [`claudedocs/research/2026-12-10-show-header/NOTES.md`](../claudedocs/research/2026-12-10-show-header/NOTES.md).

- **Score line (#81).** A white, filled star leads the score in a show's facts line and in each episode row (`[star] 8.7 - 7 seasons - 176 episodes`). The facts line is 14% smaller than before.
- **Header column (#81).** The info column beside the poster is one flex column as tall as the poster: title, facts, the Resume and Random row, then the controls row pinned at the bottom, so its bottom edge is the poster's bottom edge. The controls row holds the season buttons (they scroll sideways in their own area) at the left and the sort control at the far right. On a phone in portrait the column is too narrow, so the controls row spans the header under the poster and the text instead.
- **Resume and Random (#81).** One row. Random keeps a fixed slot: its icon alone below a 400 px row, icon and "Random" from 400 px (a container query). With no Resume, Random is the gold primary, capped at 420 px wide. The dice is a filled rounded square with six pips cut out.
- **Toggle (#82).** The selected TV Shows or Movies tab is white, not gold. Gold is kept for the thing to tap next: Play and Resume, Random as the primary, the current /secure card and the open search outline.
- **Search outline (#82).** One solid gold line (`#ffd23f`). The black drop shadow used to paint over the ring, which made it read as a gradient; the ring is now listed first.
- **Sort pop-out (#82).** Already equal to the toggle's glass in computed styles, so unchanged. On a phone in portrait it now stays on screen.

## /secure cards: tighter buttons, the status mark in the button, a smaller icon, the title midway (5.50.0, #83)

Owner, 2026-12-10: "reduce paddinng for secure mode card buttons. move check to serve as icons in the button to left of button label. create better balance between icon, title, and button. currently the icons are a bvit too large, title should be spaced between icon and button."

- **Tighter button.** The `.btn` is 64 to 84 px high in portrait (it was 76 to 104) and 64 to 80 in landscape (72 to 100), with 4 px and 6 px padding (10 and 8). The 64 px touch floor and the 22 px text stay; so do #63's nested corners (radius = card radius minus the inset, equal left, right and bottom gaps).
- **The mark is in the button.** The badge on the big icon is gone; the icon is its glyph alone, the same in every state. The button holds one mark before the label: spinner (working), check (done), padlock (locked, or unfinished and not next), cross (blocked or no hardware; the old red badge). It takes the button's colour. The button is a size container (`container-type: inline-size`): at 11em wide or less the label is set as stacked words (`width: min-content`) so the mark sits against the text and the pair stays centred; at 6.8em or less (a phone in portrait) the mark is 0.72em instead of 0.95em so "Certificate" never breaks.
- **Balance.** The glyph is 17% smaller (0.83 of the old ink at every size). The card is a centred column with one gap, so the title's gap above (icon box to title) and below (title to button) are equal by construction, with no auto margins. The icon box is as tall as the four glyphs are on average (37.4 of 42 units), because the glyphs are centred in it and differ in height: the visible gap above the title was on average 11 to 24 px larger than the gap below before (36/30/43/26 px against 20 px on an iPhone in portrait); now it matches on average, and the short camera and tall motion glyphs differ from the mean by up to 3 units (7 px on an iPhone, 12 px on an iPad in portrait).
- **Evidence:** `claudedocs/research/2026-12-10-secure-balance/` (`balance.mjs`, `results-before.json` from 5.49.1, `results-after.json`, screenshots of seven states at iPad landscape and iPhone portrait). Tests: "/secure (#83, 5.50.0)" (four, 245 in all).
- **Only a real iPad or iPhone can confirm:** how the 14 px check reads on a phone at arm's length, and the font (the harness is WebKit with the Mac's system fonts; a device's rounded font may be a few px wider, which the shrinking mark absorbs).

### /secure flow walk, "clicking buttons should not unset other buttons", and no automatic asks (5.50.1, #83)

Owner, 2026-12-10: "clicking buttons should not unset other buttons", then "identify any other auto clicking from previous implementations we need to remove?". The rule: a tap on any card's button, and the visibilitychange (hidden, visible) and pageshow events that a permission prompt, the Shortcuts hop or the Settings trip raise around it, change that card only; and nothing on the page asks for a permission by itself. (Since #84 Camera and Motion are one pair: a tap on either asks both and both cards follow; the cards outside the pair stay untouched. See the last section on #84.)

- **Proved first, in WebKit with stubs** (`claudedocs/research/2026-12-10-secure-balance/invariant.mjs`): four buttons x eleven starting combinations of the other cards (green, orange, locked, blocked, a ping still waiting, and the arrival by the hop), plus a sequence. 5.50.0 failed 8 of 17 of the cases it was run on (`invariant-results-before.json`): (1) **the automatic asks**: after the hop the page asked the camera by itself, and the first tap on anything (a button, Back, an empty area) asked Motion through a capture listener on the whole document and turned the Motion card green or "armed"; (2) a ping left waiting by a cancelled "Open in Shortcuts?" question, then a tap on Certificate, Camera or Motion and its trip: the old ping counted the trip as the Shortcut's, found no change on the Pi and marked the Shortcut missing, which turned it back to "Install Shortcut" and locked Camera and Motion; (3) a camera status object that says `prompt` again after an allowed, stopped stream, then a tap on Motion: Camera went from green back to orange (`cameFront` and `recheckSoon` copied the status into the card). 5.50.1 passes all 45 (`invariant-results.json`); every case also checks that a tap asks only its own permission, inside the tap.
- **Removed (`web/secure.html`, `web/secure-state.js`).** `startSetup()` (the camera question asked by the page after the hop, which could hang on iOS) with its 3 s fallback (`CAMERA_WAIT_MS`, `camTimer`); `armMotion()` (the document-wide `touchend` and `click` capture) with the `armed` motion phase, the spinner-while-armed card state and the `motionPhase` input. After the hop nothing is asked: the page arrives with the Camera and Motion buttons live (the first unfinished one gold, #62; the other dim but live, #66), and the permissions are asked only by a tap on the Camera or the Motion button, inside that tap (the click handler; since #84 that one tap asks both). Kept: the hop to https once the certificate probe is green, the status polling, and the `#setup=1` flag only to hold the lower cards for 0.7 s while the permissions are re-read.
- **Fixed.** A tap on another card's button drops a waiting ping first (`clearPing(); render()` in the click handler). A granted camera stays granted for the page's life (`readCamStatus`, `camGranted`); only `denied` overrides it. `run()` renders before it navigates, so the spinner (or the next word, "Trust Certificate") shows at once and not at the next 2 s poll.
- **The walk** (`walk.mjs`, `walk-results.json`, 20 steps, one line each): nothing done, a tap on a locked button (toast), Install and Run Shortcut (the Pi confirms after the page went away), Install and Trust Certificate (the https probe, the hop), Camera and Motion each by their own button inside the tap (5.50.1; the walk of #84 below has the combined ask), "All set" once, Motion first, taps elsewhere (nothing asked, nothing changes), and the four failure paths (Camera blocked, Motion blocked, no camera, no motion sensor). By design (#58): with the Shortcut ready, Install Certificate runs the Shortcut with the text `profile` (no file link).
- **Only a real iPad or iPhone can confirm:** the real prompts (camera, motion), "Open in Shortcuts?" and the Shortcuts and Settings round trips; whether iOS's camera status object really says `prompt` after a stopped stream (the stub models it; the fix does not depend on it); the timing of the page's hide and show around a prompt; and that a tap on the Camera button asks the camera inside the tap on a real device (the stub only records the event type).

### Sort polish: teal, solid icons, a triangle, Duration, a 4 px band (5.51.0, #85; the band went back to 8 px in 5.54.1, see the last section)

- **Teal.** The sort button and its selected row read `--teal: #0b8a73` (white on it 4.29:1, on the old mint 1.57:1). Nothing else reads it; `--mint` (#4ee6c0) stays for the seen mark, the toggle menu's press and AirPlay casting.
- **Solid icons** (the table in `web/app.js`, 24 px box, `fill`, no outline): A-Z is a bold A over a bold Z, Year a calendar (a header band, two rings, a solid date square), Duration an hourglass, Score the star from #70, and the show page's own order a solid list. The direction is a solid triangle (`tri`, up for ascending, turned 180 degrees for descending with the same spring); the arrow and the book are gone from the table. Each glyph's ink centroid is on the control's centre line (`GLYPH_SHIFT`, `GLYPH_NUDGE_X` in `lib.js`, measured by `claudedocs/research/2026-12-10-sort-polish/shots.mjs`).
- **Duration** (hourglass, short first, a missing runtime last either way): movies by their own runtime, shows by the median episode length (`durationOf`, `medianDuration`), episodes by theirs. Under Duration a poster's caption is its runtime. The state service checks only the shape of a saved sort (a flat object of short strings), so `pref:sort:<view>` = `{key:'duration',dir}` syncs like the others; an older build falls back to its default. On a phone on its side the fixed home pop-out has 56 px rows, so its fourth row stays on screen.
- **The band is 4 px at its floor, one number in three places** (`NOTCH_BAND_MIN` in `lib.js`, `--tb-min` in `app.css`, the inline `.topband` height in `index.html`; a test holds them equal and checks that the arcs end on the band's lower edge at every safe-area height). The buttons did not move, so the scoops' gap is 22 px (18) and the notch's tiles ride 4 px higher. Only a real iPad shows whether Safari's bar tint holds at 4 px (the Simulator found 4 px flaky in #46); `?band=6` tries another thickness without a build, and the number to change is `NOTCH_BAND_MIN` with `--tb-min` and the inline height.

## The Magic runtime: tools/build-magic.mjs and web/vendor/magic/ (#86, part of #51; no build id change)

Magic mode (#51) draws a live cut-out of the camera over the playing video with cutout (the sibling project `../cutout`, TypeScript, used as source). The built runtime is committed once so a clean-worktree deploy needs neither `../cutout` nor `/Volumes/Models`, and `deploy.sh` needs no change. The player `import()`s it on the first wand tap ("Magic mode in the player" below) and not before. Evidence and measurements: [`claudedocs/research/2026-12-10-magic-build/`](../claudedocs/research/2026-12-10-magic-build/).

- **What is committed** (`web/vendor/magic/`, every name carries the first 8 hex of its sha256, so nginx caches it for a year and a new build is a new URL): `magic-<hash8>.js` (cutout, its controls panel, zod and the MediaPipe JavaScript in one ES module, 697,986 bytes, 194,165 gzipped (the figures before #90 were 698,593 and 194,451)), `wasm-<hash8>/vision_wasm_internal.wasm` (14,936,533 bytes, 4,317,505 gzipped at nginx level 5) with its loader `vision_wasm_internal.js` (336,957 bytes, 82,817 gzipped), `selfie_segmenter-<hash8>.tflite` (249,537 bytes, not compressible), the MediaPipe `LICENSE-mediapipe-tasks-vision.txt` (its 1.3 MB NOTICE stays in the npm package) and `MANIFEST.json`.
- **One wasm variant.** `FilesetResolver.forVisionTasks(base, useModule = false)` loads `vision_wasm_internal.{js,wasm}`; only `forVisionTasks(base, true)` asks for the `vision_wasm_module_internal` pair, and cutout passes no second argument (`cutout/src/segmenter.ts:228`, `@mediapipe/tasks-vision` 1.3.0). So Safari loads the `internal` pair, which a WebKit run confirmed (the only wasm request was `vision_wasm_internal.wasm`).
- **How the page uses it.** `const m = await import('/vendor/magic/' + entryFile)` (`entryFile` is in `MANIFEST.json`, served `no-cache`), then `m.createLiveVideo({ source: 'camera', assets: m.magicAssets })`. `magicAssets` is `{ wasm, model }`, the two hashed addresses of this build, resolved against the module's own URL. The module also exports `attachControls` and `persistenceActions` (cutout's opt-in panel). The camera is asked for with `{ audio: false, video: ... }` (`cutout/src/camera.ts:116`), so there is no microphone prompt.
- **Rebuild** (only when `../cutout` changes; on the Mac, with `(cd ../cutout && npm ci)` done once): `node tools/build-magic.mjs`, then commit `web/vendor/magic/`. The script bundles `../cutout/src/index.ts` with esbuild 0.28.2 (cutout's own copy when it is that version, else `npx --yes esbuild@0.28.2`), copies the wasm pair and the licence from `@mediapipe/tasks-vision`, copies the model after checking it against `cutout/models.manifest.json`, and rewrites the folder so no stale file stays. Same inputs give the same bytes and the same `MANIFEST.json` (sorted keys, no clock).
- **Check.** `node tools/build-magic.mjs --check` exits 0 when every input in cutout and every file on disk matches `MANIFEST.json` and a rebuild in memory gives the same manifest; it exits 1 and names the file when an input or output differs, a file is missing or a stray file is in the folder; it exits 2 when it cannot run (no `../cutout` or no `node_modules` there). `MANIFEST.json` holds the cutout commit (provenance only: a moved commit with identical input hashes is not a difference), the esbuild version and arguments, the sha256 of the 138 input files, the sha256 and byte size of every output, the module's exports and a hash of the script itself. `tests/lib.test.mjs` checks that every listed file exists with its recorded size and sha256, that the names carry their hashes and that no other file is in the folder; it needs no cutout.
- **nginx** (both site files, identical after `server_name`): `application/wasm` is in `gzip_types`; `/vendor/magic/` gets `Cache-Control: public, max-age=31536000, immutable`; a `.wasm` there is typed `application/wasm` even on an nginx whose `mime.types` has no wasm line; `MANIFEST.json` is `no-cache`. gzip runs per request at level 5, once per device (the browser then keeps the file), which is CPU the Zero W has not been measured on.
- **Only a real iPad can confirm:** the camera permission and the camera itself, the speed (the WebKit run used a canvas stream on the Mac, GPU path, about 7 ms per frame averaged over the first 10 frames in two runs, 4.3 s and 0.6 s from `createLiveVideo` to ready; not an iPad), the first-load time of 4.3 MB over the Pi's Wi-Fi and the gzip CPU on the Zero W.

## Magic mode in the player: the wand, the camera layer and the cutout controls (5.52.0, #87, part of #51)

- **The wand** is a solid wand-with-sparkles glyph, a 64 px `.pbtn` at the start of the player's buttons group (`cutBtn, wand, air, mute, full screen`), shown whenever a video is in the player, not behind the grown-ups switch. Off it is white; on (from the tap, while the runtime loads, and while it runs) it is the sun with a dark glyph, `aria-pressed`. Sounds are the app's own (`favorite-on`, `favorite-off`, `error`), the pop is the heart's spring, a refused or missing camera is one short shake and the wand goes back off. No words on screen: both buttons are glyphs. A sliders button appears next to the wand only while magic runs and opens the bundle's own controls panel (`attachControls`).
- **What a tap does** (`magicMode` in `web/app.js`, rules in `web/lib.js`: `magicStep`, `cutoutBox`, `cutoutFrame`): fetches `/vendor/magic/MANIFEST.json`, `import()`s the entry it names, mounts `createLiveVideo({ source: 'camera', assets: m.magicAssets })` in the `.pcam` layer (media below, camera, controls above; the layer takes no tap) and the bundle asks for the camera, video only. Nothing under `/vendor/magic/` is requested before the first tap. The slot fills the camera layer; the child's frame inside it is bottom centre, 45 percent of the stage height in the camera's own aspect (`cutoutBox`), seeded again when the camera answers and when the stage turns. The bundle's panel gets 64 px targets from one style sheet added to its open shadow root, and on a portrait screen sits across the top (52 vh) so the child stays in view; its Save preset button raises `km:magic-save` on the window with `{ t, preset }`, which the scenes below store.
- **Every stop lets go of the camera** (`release`: the bundle's `dispose` stops the tracks, the panel is detached, the layer hidden): wand off, player closed (or a second player opening), video ended, `visibilitychange` to hidden, `pagehide`. A stop while the runtime or camera is still coming voids the start.
- **Performance fallback.** Every 2 s the live stats are looked at; a cut over 80 percent of the frame time, or under 70 percent of the frames asked for, is late; two late looks in a row lower the camera's frame rate 30, 24, 15, 10 (the segmenter cuts once per camera frame). It never rises again in the session and never touches the movie's own frame rate. Debug state: `window.__kmMagic`.
- **Evidence** (`claudedocs/research/2026-12-10-magic-player/magic.mjs`, WebKit with a canvas stream for the camera, quiet): no `/vendor/magic/` request before the tap, then the manifest, module, wasm and model; the camera request is `{ audio: false, video }` made while a user activation is live; every stop path leaves the track `ended`. **Only a real iPad can confirm:** the camera prompt in the home-screen app, the speed of the cut on the A-series chip, and whether the movie's sound is interrupted when the camera starts.

## Magic scenes: the player saves, loads and plays presets (5.53.0, #89, part of #51)

- **One shared list per video** on the Pi (`GET` and `PUT /state/v1/magic/presets?video=<library path>`, [`state-api.md`](state-api.md)): keyframes `{ t, preset }`, read by every profile and device, any child may save. Rules are pure in `web/lib.js` (`snapT`, `presetAt`, `sceneStep`, `saveKeyframe`, `mergeKeyframes`, `parseKeyframes`, `magicKeyframe`, `scenePatches`); the I/O is `sceneRead`, `sceneLoad` and `sceneFlush` in `web/app.js`, through the app's own `fetchT`.
- **Apply.** When magic turns on, the list is read while the camera comes up and every preset is parsed with the bundle's own `SettingsPreset` (a keyframe that does not parse is dropped, never repaired). While magic runs, `timeupdate`, `seeked` and (where the browser has it) every video frame ask `sceneStep` for the latest keyframe at or before the playing time; it is put on the cutout, as cutout's own apply does, only when the answer changes. Before the first keyframe nothing is applied (the live look stays); a seek back before it forgets, so playing on applies it again. A turned stage re-seeds the child's place and then re-applies the scene. Magic off runs none of it.
- **Save.** The panel's Save preset adds `{ t, preset: { label, values } }` at the playing time snapped down to 0.1 s (the label is the time, `m:ss`); the same snapped time replaces; at 64 a new time is refused (the list is unchanged, the button shakes) and a replace is still allowed. Feedback is the app's sparkle and a pop, no text. The whole list goes in one `PUT`. If the Pi is out of reach the keyframe stays in memory for the session and `runSync` sends it on its next tick; a list that was never read is read first, so an offline save cannot wipe the others. A refusal that cannot succeed (a 4xx other than 408 and 429) is not retried.
- **Evidence** (`claudedocs/research/2026-12-10-magic-presets/scenes.mjs`, WebKit, a stubbed `/state` route, quiet): saves at 10 s and 40 s, seeks to 30 s (first look), 50 s (second), 5 s (none), play through 40 s, reload (both read back), a bad keyframe dropped, the Pi down, a full list. **Only a real iPad can confirm:** the Save button's feel under a child's finger and the look of a scene change at 60 fps on the A-series chip.

## No third party: the MediaPipe usage logger is cut out of the runtime, and a policy backs it (5.54.0, #90, part of #51)

- **What was there.** `@mediapipe/tasks-vision` 1.3.0 ships a usage logger (a class with `setInterval(flush, 60000)`): every 60 s `flush()` POSTs a protobuf (task type, frame counts, timings) with an `x-goog-api-key` header to `https://odml.pa.googleapis.com/v1/log`. It was the only third-party address in `web/`; every icon is an inline SVG and there is no web font, so nothing was ever asked of Google Fonts or gstatic.
- **What the build does** (`tools/build-magic.mjs`, `USAGE_LOGGER`): it rewrites that one class in a patched copy of `vision_bundle.mjs` and points esbuild at the copy with `--alias`. The patched class sets no timer, never sends, empties its queue and calls the success callback; it also sets the package's own `error` flag, so the callers stop queueing entries. The URL and the key header are not in the output. The wasm is untouched (its `type.googleapis.com/...` strings are protobuf type names, not requests).
- **It cannot go back unseen.** The pattern must match the package source **exactly once** or the build fails with a message that names the cause (a tasks-vision upgrade renamed or changed the logger); after the bundle is made it is scanned, and the build fails if `odml.pa.googleapis.com`, `x-goog-api-key`, `gstatic.com` or any `googleapis.com` host except `type.googleapis.com` is in it. `MANIFEST.json` records the transform (`transforms`: name, pattern, flags, replacement, the input and patched hashes). The rewrite is a pure function of the source text, so `node tools/build-magic.mjs` twice gives the same bytes and `--check` still exits 0. Tests: the fixture and the real source, the failure on no match and on two matches, the host list of the committed runtime (an allow-list of inert strings: the SVG namespace and zod's JSON-Schema ids), and the loader's URLs all in comments.
- **The backstop.** `web/index.html` has `<meta http-equiv="Content-Security-Policy" content="connect-src 'self' blob: data:">` before any script: the browser refuses any `fetch`, XHR, WebSocket, EventSource or beacon to another origin, so a future third-party request is blocked, not just absent. Media, images, scripts and styles are not limited. `web/secure.html` has none, because it fetches `https://kidsmedia.local/healthz` from the http origin on purpose.
- **Evidence** (`claudedocs/research/2026-12-10-magic-telemetry/network.mjs`, WebKit, quiet, a canvas stream for the camera, 70 s of real time so the 60 s tick would have fired): see `results-fixed.json` and `requests-fixed.json` (232 requests, all to the page's own origin, zero policy violations, `runtimeTelemetryPageErrors` 0), and `build-proof.txt` (build, `--check`, byte-identical rebuild, the failure when the pattern stops matching). Two controls on the pre-#90 runtime show the harness would have seen it (`results-old-no-csp.json`: the POST to Google is logged and aborted in the browser) and that the policy stops it (`results-old-with-csp.json`). **Only a real iPad can confirm** the same quiet network on the real device (Web Inspector network tab, or the router's DNS log, over a few minutes of magic mode) and that Safari applies the policy to the saved-to-home-screen app.

### The top band is 8 px again (5.54.1)

The 4 px band from 5.51.0 (#85) did not keep Safari's top bar black on the owner's iPad (reported 2026-12-10: "the black strip is no longer making top browser ui black"). The #46 measurements had already said 4 px was flaky (black 2 of 3 in the iOS 26 Simulator) and 6 px and up reliable; 8 px is what worked on the iPad for every build before 5.51.0. So `NOTCH_BAND_MIN` (`web/lib.js`), `--tb-min` (`web/app.css`) and the inline `.topband` height (`web/index.html`) are all 8 again, still ONE number in three places, and every number that followed from it went back with it: the scoop gap 18 px, the first notch tile 18 px under the top, the notch's bottom padding 8 px. The sort polish, the Duration sort and every other part of #85 stay.

To find the thinnest band that works on the device, open the app with `?band=6` (or 5, 7) in the address of a Safari tab and look at the top bar: the number is applied to the band only (the arcs keep the 8 px geometry), so it is a quick test of the tint and not a look at the final notch. When one value holds on the iPad, the three constants and the tests change together.

### The page behind the player is black (5.54.2, #92)

The player and its stage were already black and fixed to the viewport, but the page behind them is purple (`body { background: var(--bg) }`, and the inline rule in `index.html`), and with no background on `html` that purple is the page canvas. Where the browser draws its bars (Safari on an iPhone, the home-screen app under the status bar) the canvas showed through. While a video plays (`body.playing`) both `body` and `html` (`html:has(body.playing)`) are now black, so the canvas and the colour iOS samples for its bars are black at every edge; the home page is purple as before. The status bar's own icons (time, battery) are iOS's and stay; they sit on black. Not verified on a device.

### /secure: one tap asks camera and motion together; the Shortcut runs itself once on return (#84, option B items 1 and 2)

Owner, 2026-12-10, on #84: "no domain for this given local and ad hoc usage" (option A is out, option B is built) and, on pace: "we should be able to do all this work more rapidly--lets take swags rather than being totally by the book". This is the web lane (`web/secure.html`, `web/secure-state.js`). Items 3 and 4 (the Shortcut fetches and opens the profile itself; the real system-tap count) are the Shortcut lane's in `shortcuts/`, and the Certificate card collapsed in the follow-up at the end of this file.

- **One tap asks both** (`askBoth`). A tap on the Camera or the Motion button makes both permission calls inside the one click handler, the motion call first (`DeviceMotionEvent.requestPermission`, synchronously, as the iOS gesture rule needs), then `getUserMedia`. Each card follows its own answer: a granted one turns green and reads Allowed even when the other is blocked, and a blocked or missing sensor keeps its own word (Camera Blocked, No Camera, Motion Blocked, No Motion). The tapped card is always asked; the other only while it is still open (orange or asking), so a granted, blocked or missing card is not asked again. That also makes a second tap the fallback when iOS refuses the second call made in one gesture: the refused camera stays live (a refusal at once is a missed tap, not a denial) and the next tap asks only it. Camera stays the gold card; no state was removed.
- **The Shortcut runs itself once on return** (`autoRun`, `autoRunDecision` in `secure-state.js`). The Install Shortcut tap (the download) arms one automatic run (`saved.autoAt`, the time of the tap). When the page is back in front (load, `pageshow`, or `visibilitychange` to visible) after it left, it calls the same `run('ping')` the Run Shortcut button calls, so the same `shortcuts://x-callback-url/run-shortcut?name=KidsMediaSetup...` address goes out and the same ping, Pi baseline and pong rules decide the result. It fires at most once per install attempt, and never: with no Install Shortcut tap, later than 10 minutes after it (`AUTO_RUN_MS`, the ping window), while a fresh answer or a ping is already there, while the page is hidden or still loading, or again after a failure (any ping, automatic or by the button, uses the arm up before it navigates, so a silent failure never repeats; a new Install Shortcut tap is a new attempt). If Safari blocks an open that no tap made, nothing else happens: the card reads Run Shortcut and its button works exactly as before.
- **The #83 rule still holds**, with the pair as one group: the all-cards-untouched matrix passes for every button (45 cases: four buttons by eleven starting states plus a sequence), including after the combined ask and after the automatic run (`claudedocs/research/2026-12-10-fewer-taps/invariant.mjs`).
- **Page taps** (`taps.mjs`, `flow-table.md`): 7 before (Install Shortcut, Run Shortcut, Install Certificate, Trust Certificate twice, Allow Camera, Allow Motion), 5 after. This lane removed **Run Shortcut** and **Allow Motion**. The issue's "6 to 3" counts the two Trust Certificate taps as one, so it was 6 to 4 for this lane; the Certificate follow-up at the end of this file takes it to 3.
- **Evidence:** `claudedocs/research/2026-12-10-fewer-taps/`: the walk (28 steps: the happy path, the Motion button, taps elsewhere, five answers of the pair, seven automatic-run cases), the invariant matrix, the tap counts and the flow table. WebKit with stubs, quiet; a stub is not a device.
- **Only a real iPad can confirm:** whether Safari allows the scripted `shortcuts://` open (the harness cannot tell: a stub page stays put whichever Safari does), whether one tap really shows both system prompts in turn, and whether a granted motion survives a blocked camera on a device.

## The Shortcut's certificate run: one run downloads the profile and opens Settings (#84, items 3 and 4)

Owner, 2026-12-10, on #84 option B ("no domain for this given local and ad hoc usage") and on the pace ("lets take swags rather than being totally by the book"). `KidsMediaSetup` has a fifth text, `certificate`, and one run of it does this, in order: it makes the same ping as before (`GET http://kidsmedia.local/state/v1/setup/seen?step=shortcut`), first, so a run that starts is recorded and an unreachable box stops it before anything opens; it opens `http://kidsmedia.local/state/v1/setup/profile` in Safari (the Pi records the download itself when Safari fetches it, so there is no new ping and `tools/state_service.py` needs nothing); it waits (Wait to Return) until the grown-up has tapped Allow and Close and come back to Shortcuts, so Settings does not open before the profile exists; then an iPad or iPhone opens Settings at Profile Downloaded (`prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested`) and a Mac opens Keychain Access (the existing Mac branch, now after the profile), each followed by a second Wait to Return; then it outputs `certificate`, which is when the page's `x-success` brings the grown-up back. The page should call it with both `x-success` and `x-error`. `ping`, `profile`, `settings` and `trust` are unchanged, and the trust switch on an iPad or iPhone (About, Certificate Trust Settings) is still the `trust` text. No action in a text mode shows an alert, menu or result sheet (tested); what is left is iOS's own: Safari's "Open in Shortcuts?", the first-run local network question, the profile Allow and Close, Settings' Install steps, and the two returns to Shortcuts (pauses, not prompts). The generator now writes the same bytes on every run (version 5 UUIDs from the build order, not `uuidgen`), and `web/ca/KidsMediaSetup.shortcut` is a byte copy of the signed `shortcuts/KidsMediaSetup.shortcut` (the SHA-256 test). **Only a real iPad can confirm:** that iOS accepts the Open URL chain, that the profile prompt shows before Settings opens, that Wait to Return resumes from the status-bar link after Safari and after Settings, and the real count of system taps.

### /secure: the Certificate card runs the Shortcut's certificate text, and trust follows by itself (#84, option B item 3, page side)

Owner, 2026-12-10, on #84: "no domain for this given local and ad hoc usage", and on pace: "lets take swags rather than being totally by the book". The Shortcut lane gave `KidsMediaSetup` a fifth text, `certificate` (the section above); this is the page side (`web/secure.html`, `web/secure-state.js`).

- **Install Certificate is one run.** With a fresh Shortcut answer (the card order Shortcut, Certificate, Camera, Motion is unchanged, so this is the only time the card is live), the button runs the Shortcut with the text `certificate` through the same `run()` as every other run, and with both `x-success` and `x-error` pointing at `/secure`. The card keeps its word ("Install Certificate", gold) until the run comes back or the Pi reports the profile; then it reads "Trust Certificate" (which runs the `trust` text), then "Certificate Trusted" when the https probe passes. No word, icon or card was added.
- **The return** (`certificateReturn`, pure, tested): `?result=certificate` with an Install Certificate tap on record no older than 10 minutes (`AUTO_RUN_MS`) means the profile is installed and Settings was visited: the saved step becomes `trust`. An `x-error` return with a tap on record means the Pi was not reachable before anything opened: nothing changes except that the one automatic trust run is used up. A stale, foreign or unarmed `?result=certificate` is ignored (the Pi's `profile` still moves the card on).
- **Trust follows by itself, once** (`autoTrust`, `autoTrustDecision`, which calls `autoRunDecision`, so the window, the arm and the ping rule are the Shortcut auto-run's own). `run('certificate')` arms it (`saved.trustAt`, the time of the tap); every other run, the trust run itself and every ping, uses it up before it navigates (`saved.trustAt = text === 'certificate' ? Date.now() : 0`). It runs the same `run('trust')` the Trust Certificate button calls, only when: the tap is on record and no older than 10 minutes, the page came back from the certificate run (`saved.certBack`, set at load from the callback), the page is visible and loaded, no ping is out, the certificate is not already trusted, and the card itself offers the trust run. If Safari blocks an open that no tap made, the Trust Certificate button is the fallback exactly as before. It does not chain on the Pi's `profile` alone: the Pi records the profile at the first fetch, before the grown-up has tapped Install, so running the trust page then would open it over a profile that is not installed yet. A grown-up who goes back to Safari by hand (the run stays paused, no callback) gets the old path: the Pi's `profile` moves the card to "Trust Certificate", which runs `settings`, then `trust`.
- **The direct route still works.** `http://kidsmedia.local/state/v1/setup/profile` opened in Safari by hand is recorded by the Pi, and `profile` moves the card on. Without a fresh Shortcut answer the button is the plain link to it (it is dim and disabled behind the Shortcut card in the strict order, so it is live only when the Certificate is the current card).
- **Rules kept.** A tap on any one button changes only its own card: the all-cards-untouched matrix passes for every button (45 cases, 0 failures). Only the first unfinished card is gold; nothing is asked or run by itself except the two guarded runs (the Shortcut's `ping` after Install Shortcut, and `trust` after the certificate run).
- **Page taps** (`claudedocs/research/2026-12-10-fewer-taps/flow-table.md`, `taps.mjs`): 7 at 5.56.0, 5 at 5.57.0, **3 now**: Install Shortcut, Install Certificate, Allow Camera. The issue's target (6 to 3, counting the two Trust Certificate taps as one) is met by its own count. The system taps are the Shortcut's and iOS's and are unchanged by this page; the real count needs a device.
- **Evidence:** WebKit with stubs (a stub is not a device), quiet: the walk (37 steps; the new flows are the happy path to the trust run, an error return, back by hand, too late, no tap on record, already trusted, once then the button, and a ping using the arm up), the matrix and the tap counts. **Only a real iPad can confirm:** that Safari lets the page open `shortcuts://` for the trust text with no tap (if it blocks it the page needs one more tap, 4 in all), that the second Wait to Return of the `certificate` text brings the grown-up back to the page, and the tap-by-tap count.

### /secure: Install Shortcut can use an iCloud share link (#96, dormant until a link is set)

Owner, 2026-12-11: "also couldnt we share the shortcut via icloud rather than needing to download? smoother to install for user". The page side is built and dormant: `SHORTCUT_ICLOUD = { url: '', sha256: '' }` in `web/secure-state.js` is empty, so Install Shortcut downloads the file from the Pi exactly as before. (It sits in `secure-state.js`, next to `SHORTCUT_NAME`, and not in `lib.js`: `/secure` imports only `secure-state.js`, and `lib.js` is the 116 KB bundle of the main app.)

- **The route** (`installRoute`, pure, tested as a table): the Install Shortcut tap goes to `SHORTCUT_ICLOUD.url` only when `url` is a non-empty string AND the page found the internet reachable; otherwise it is the local download. The words and the one button do not change, and the tap arms the one automatic run on return (`autoRun`, 10 minutes) the same way on both routes.
- **The probe:** only when a link is set, once at load, `fetch('https://www.icloud.com/', { mode: 'no-cors', cache: 'no-store' })` with a 2.5 s abort. Any answer counts as online, an error or the timeout as offline. The answer is kept in a variable, so the tap stays synchronous (`location.assign` inside the tap). A tap before the probe has answered takes the download. The probe never touches a card and never throws into the page.
- **Recording:** `tools/share-shortcut-icloud.sh` records the link in `SHORTCUT_ICLOUD.url` and the SHA-256 of the served file (`shasum -a 256 web/ca/KidsMediaSetup.shortcut`) in `sha256`. It scripts the Shortcuts app (delete a library copy named exactly `KidsMediaSetup`, import `web/ca/KidsMediaSetup.shortcut`, Share, Copy iCloud Link), reads the link from the clipboard, checks it with one read-only fetch of Apple's record API, deletes its library copy, checks that the link still answers, and only then writes the line and runs the web tests. The Shortcut must be shared again after every change to it: a test fails when the recorded hash no longer matches the file. The release steps are in `shortcuts/README.md`; the macOS 27 findings and the measured runs are in `claudedocs/research/2026-12-11-icloud-share/README.md`. Measured: two real runs exited 0 in about 85 s each, and Apple's record API answered HTTP 200 with the name `KidsMediaSetup` after the library copy was deleted, in both runs. Only a real iPad can show that the recorded link opens the Add Shortcut sheet in one tap.
- **Re-share rule:** editing a shortcut does not update a link shared earlier, so after any change to `KidsMediaSetup` the owner shares it again. Each share made a new address in the measured runs (two real runs, two different links). The link needs the internet: on the Pi's own hotspot (no internet) the probe fails and the download is used.
- **The test:** when `url` is set it must match `^https://www\.icloud\.com/shortcuts/[0-9a-f]{32}$` and `sha256` must equal the SHA-256 of `web/ca/KidsMediaSetup.shortcut`; otherwise the suite fails with "the Shortcut changed: share it again from Shortcuts and update SHORTCUT_ICLOUD". With the empty default it passes.
- **Evidence:** WebKit with stubs (a stub is not a device), quiet, `claudedocs/research/2026-12-11-icloud-install/route.mjs` (a FAKE link is injected by the harness only; the shipped constant stays empty): link set and probe online goes to the link; probe failed, probe hung past 2.5 s, tap before the probe answered, and an empty link (no probe made) all download; the return trip fires the one automatic run in every case; no other card changes. This WebKit never loads a navigation to www.icloud.com, so the harness reads the tap's navigation from the Navigation API's `navigate` event. **Only a real iPad can show:** that `https://www.icloud.com/shortcuts/<id>` opens the Add Shortcut sheet in one tap from `location.assign`, that Safari shows `/secure` again on return (the tab stays on the page behind the sheet) so the automatic run fires, and that the probe agrees with the real network.

## The player's controls answer the touch (5.61.0, #103)

Owner, 2026-12-12: "touching playing video to bring up controls seems to lag causing user to tap multiple times. player controls eg timeline for scrubbing should be placed at bottom of view port rather than bottom of video block. lets ensure ui is always ready to be tapped and activated by user". The measurements, the scripts and a screenshot per size are in [`claudedocs/research/2026-12-12-player-responsiveness/`](../claudedocs/research/2026-12-12-player-responsiveness/README.md) (Playwright WebKit, `quiet()`, no Simulator).

- **The press, not the release.** A press on the hidden, blank layer shows the controls and plays its sound on `pointerdown` (`ctl` in `openPlayer`, `ctlReveals` in `lib.js`). The click that ends that press is swallowed (`clickSwallowed`, until 700 ms after the finger lifts), so the Play button that appears under the finger at the centre is not pressed by the tap that revealed it; the next tap on it plays or pauses as before. Measured at a 120 ms hold: controls visible and answering 164 ms after the press before, 13 ms after.
- **Fade out stays, fade in is instant.** `.pctl` carries no transition; `.pctl[data-show="0"]` carries `opacity var(--dur-fade)`, so only the way out fades (the old way in took about 180 ms to reach full opacity, and the controls answered a touch for 33 ms before they were half visible). `--dur-fade` is real time, as before (see Sounds and half-speed motion).
- **Nothing moves under a finger.** The entrance (`stage-in`) and the fullscreen settle (`stage-settle`) run on `.pmedia` and `.pcam`, the video and its camera slot, never on `.pstage`, so the controls above them stay put (at `--spd` 2 every control moved up to 90 px for about 0.9 s after the player opened, and the X was 26% size). The X has no pop-in. The title still rises (it is `pointer-events: none` and not a control) and the Play button still takes its one breath (its centre does not move and it only grows).
- **A button that cannot answer is not drawn.** `.pair:disabled { visibility: hidden }`: with no AirPlay target around the player's AirPlay button leaves its slot empty instead of dimmed (the slot stays, so Magic and Mute do not move when a TV appears). Outside the player the dimmed disabled states are unchanged: `.stplay:disabled` (Play on Home with nothing played yet), `.restart[aria-disabled]`, `.air:disabled` on the movie page, `.gu-seg button:disabled` and the `/secure` waiting cards.
- **The bar.** It was already 14 px above the bottom edge at 820x1180, 1180x820, 393x852 and 852x393 (the stage fills the viewport). Two things changed. `bottom: max(14px, var(--sab))` replaces `calc(var(--sab) + 14px)`, so a home-indicator device gets 34 px, not 48. At 393 px and below 700 px wide the bar wraps in two rows, and `.pbtns { order: -1 }` puts the buttons in the upper row so the timeline is the bottom row (82 px up before, 18 px now). On a landscape iPad the 72 px pill still overhangs the picture's bottom edge by 8 px, because a 16:9 film leaves only a 78 px letterbox strip.
- **The click gate is unchanged (#37).** In `initGuard`, a player tap is dropped only when the contact radius is over `PALM_RADIUS` (46 px; measured: radius 46 delivered, 47 dropped), and a resting second finger does not drop it (the multi-finger rule skips `.player`; measured: delivered). A palm press now also reveals the hidden controls on `pointerdown` (nothing is activated; its click is still dropped).
- **`backdrop-filter`.** Measured in 5.61.0: frame times through eight fade cycles over a playing video differ less between identical runs than between blur on and off, so no blur cost showed on this Mac. The owner then asked for it gone anyway (5.62.0, #104): see the last section.
- **Tests:** `ctlReveals` and `clickSwallowed` (a table), and a CSS test for the fade, the entrance target, the bar and the phone order. Suite 291 of 291 (289 before).
- **Only the owner's iPad can show:** the felt delay on a real finger and screen; whether the blur drops frames over a playing film there; real element fullscreen (Playwright's WebKit has none, so it was emulated); the contact radius iPadOS reports for a small child's finger (a radius over 46 px is dropped as a palm); and the safe-area gap in the home-screen app.

## No blur on the player page (5.62.0, #104)

Owner, 2026-12-12: "remove ui blur on player page for performance improvement".

- **What went.** `.pbar` and `.player .round.close` lose `backdrop-filter`. A blur over a playing picture is re-drawn with every frame of the film, and the iPad GPU pays for it. The X keeps Back's fill (`rgba(27,17,64,.86)`) and its ring. The bar's fill goes from `.78` to `.88`, so the white glyphs stay readable on a bright picture now that nothing smears it.
- **A test pins it.** Every rule of the player layer (`.player`, `.pstage`, `.pctl`, `.pbar`, `.pbtn`, `.pseek`, `.pscrub`, `.pmedia`, `.pcam`, `.ptitle`, `.bigplay`) is checked for `backdrop-filter`. Suite 292 of 292 (291 before).
- **Not changed.** Back, search, the notch and the footer keep their blur: they are not on the player page. The cut-out controls panel comes from the vendored magic runtime (`web/vendor/magic/`), which checks whether the browser supports `-webkit-backdrop-filter`; whether it draws a blur has not been traced, and it is not edited here.
- **Only the owner's iPad can show** whether the bar still reads well over a very bright picture.

## The Apple TV button: hand the film to an Apple TV from the player (5.63.0, #105, Part B: the screens)

Owner, 2026-12-12: "add a button to video playback interface next to magic mode button to show a popup of available appletvs on network. selecting one moves playback to that appletv by using infuse api (see home-control project) to play the file directly from pi ie not casting ipad screen or using airplay from ipad. takes ipad out of the picture. when the video is playing on appletv close out from the player on ipad back to  previous page eg show or movie detail page".

This section is the screen. The box side (the scan, the credentials, the two endpoints) is Part A of #105 and lives in `docs/apple-tv.md`. The screen is built against the contract in the issue and was proved with a mocked API only.

- **The button.** `.pbtn.ptv`, `aria-label` "Apple TV", the Apple TV badge (`appletv` in the icon table, two layers; a solid wand-like glyph in 5.64.0, `tv` until then). The group is now cutout button (hidden until Magic runs), wand, Apple TV, AirPlay, mute, full screen. It is always shown and never fires on its own: only a press on it does anything. With Magic's own button shown too (five buttons) the group still fits inside the bar at all four sizes.
- **What a press does.** The press itself (`pointerdown`, not the click after the release) opens the popup at once. The page asks `GET /state/v1/atv/devices` (the cached list), then `?refresh=1` once, then asks again every 2 s while `scanning` is true, for at most 45 s from the refresh. After 45 s it stops asking and shows what it has. Nothing else on the page asks for a scan: opening the player asks the box for nothing, because the box streams the film to this device and a scan is heavy for it. Every press that opens the popup asks for one scan; the box should answer a second ask during a running scan with the same scan (a note for Part A).
- **The popup.** A child of the bar, above it, its right edge on the button's right edge (held inside the bar), at most 440 px wide, with a small pointer under the button. A solid fill, no `backdrop-filter` (#104), no entrance and nothing that moves, so the button and every row answer the first touch (#103). Rows are 72 px, the name 28 px bold, the model 17 px. Rows that do not fit scroll inside the popup (six rows scroll only on the phone on its side; they fit at the other three sizes). An outside press (a transparent layer under the bar and the X) closes it and goes no further, so it never presses Play; so does the button again, and Escape. While it is open the controls stay shown (`ctlHold` in `lib.js`); when it closes the usual 3 s clock runs again. The spinner runs on `--spd` and stops under reduced motion; the words say the same.
- **The states, in plain words.** "Looking for Apple TVs..." with a spinner (nothing answered yet, or the scan found none so far); the list (ready ones first, then by name; one that is not set up is greyed, disabled and says "Not set up"; "Looking for more..." under it while the scan runs); "No Apple TV found on this Wi-Fi" (the box's own hotspot has none; a finished scan that found none and the 45 s stop say it too); "Could not look for Apple TVs" (the box did not answer and nothing is known). A list that is already known wins over a failed refresh.
- **The hand-off.** A tap on a ready row shows "Sending..." on it and disables the others, then `POST /state/v1/atv/play` with exactly `{ id, path, position }`; `path` is the `path` that `openPlayer` received, `position` is `atvHandoffPosition(video.currentTime, video.duration)`: the floored second, except 0 under 5 s in or within the last 10 s of the film (exactly 10 s from the end counts as within). The client gives up after 50 s. The row sends on the click, after the release, so a swipe that scrolls the list cannot send a film.
  - **`ok: true`** (the Apple TV took the launch): save the place on this device, pause the video, close the popup, play the app's own `favorite-on`, call `goBack()`. The player closes onto the page it came from, the movie page or the show page.
  - **`ok: false`, a timeout or no answer:** the film keeps playing on the iPad, the popup stays open, and the row shows the box's own `message` (or a plain line per error code in `lib.js`, `atvPlayFailText`), with the error sound. The row can be tried again. The film never stops on the iPad unless the Apple TV accepted the launch.
  - If the child already left the player when `ok: true` arrives, nothing else is closed: the Apple TV plays and there is no player left to close.
- **Where the rules are.** `lib.js`: `atvHandoffPosition`, `parseAtvDevices`, `parseAtvPlay` (the two answers are parsed at the boundary), `sortAtvDevices`, `atvPollDelay`, `atvPopupModel`, `atvRowModel`, `atvPlayFailText`, `atvPopupPlace`, `ctlHold`. The picker is `atvPicker` in `app.js`, wired in `openPlayer`; the player's `stop` stops its polling and requests.
- **Tests.** 13 new in `tests/lib.test.mjs` (the position rule, the parsing, the order, the poll rule, the state, the row text, the fail text, the placement, the hold, the button's place and press, the hand-off's order of steps, the CSS rules). Three older tests that pinned the old group order and the player's `stop` pin the new ones. The CSS uses a `--z-patv` token (the z-index test) and no `touch-action: manipulation` (#37). Suite 305 of 305 (292 before).
- **Measured** (`claudedocs/research/2026-12-12-apple-tv-handoff-ui/`, Playwright WebKit, mocked API, 96 checks, all pass): at 820x1180, 1180x820, 393x852 and 852x393 the popup is inside the viewport and above the bar, every row is 72 px, and the bar's box and bottom edge equal the #103 numbers to the pixel. The popup is drawn 7 ms after the press and the first row answers a hit test at 25 ms, without moving. The polls are 2.0 s apart and stop by 45 s. Position at 37.6 s is 37, at 3.2 s and 115 s of 120 s it is 0. A success from a movie page and from a show page pauses the film, saves the place and returns to that page; a refusal keeps the film playing; a box that never answers fails the row at 35.0 s.
- **Decisions, each reversible.** The row sends on the click, not the press (a scroll must not send a film; the press gives the touch feedback and the sound). The button toggles on the press and a click within 700 ms of it is ignored; a click without a press (a keyboard or a screen reader) toggles. The sound on success is `favorite-on`, on open and on a row press `menu-choose`, on a refusal `error`. The list is kept between two openings, so the stale list shows for the few milliseconds the cached answer takes. No client-side guard against repeated scans: the box owns that. An Apple TV with any `reason` other than `not_paired` and `ready: false` also says "Not set up".
- **Only the owner's iPad and a real Apple TV can show.** Whether a small finger's tap lands on the button and on a row the first time; whether the popup reads well over a bright picture on the real screen; whether Infuse starts the film at the place the iPad was and how long the real hand-off takes (the 50 s limit sits just above the box's own 45 s stop for one play); whether the iPad's own idle timer or lock screen changes anything while the player is paused on the way out; real Bonjour discovery on the home network and what the box's scan costs while it streams; and how the sounds feel with a real speaker. Playwright's WebKit has no element fullscreen and no AirPlay, and a touch tap there lasts a few milliseconds, not a child's 120 ms.

## Apple TV on the pages, new glyphs, bigger scores, the footer on Home only, a card you can see (5.64.0, #109)

Owner, 2026-12-12, the seventh change (the other six are quoted in #109): "tv movies toggle selected state should invert to white-gray gradient backgroubd with black label text". The numbers below are from Playwright WebKit at 768x1024, 1024x768 and 390x844 (`claudedocs/research/2026-12-12-web-ui-v5-64/`: `measure.mjs` for the before and after boxes, `proof.mjs` for the behaviour, with the screenshots). Real touch, real sound, real AirPlay and a real Apple TV are not provable on the Mac and are not claimed.

- **Glyphs.** `ICONS` has two new filled entries, `appletv` (a rounded box with the status light as a hole; replaced by the two-colour badge in 5.65.0, below) and `airplayaudio` (a dot, two open rings and the triangle). The Apple TV buttons (`tvBtn` in the player, `atvPageBtn` on the pages) draw `appletv`; every AirPlay button (`airplayBtn`: the player bar, the movie row, the cards) draws `airplayaudio`. The old `tv` and `airplay` entries are gone (no other use; the footer tabs use emoji). The first Apple TV slab was 10 units tall and read as a flat bar at 38 px, so it is 12.
- **The popup without the player.** `atvPicker` is one machine with the player's parts injected (`mount`, `place`, `hold`, `position`, `canSend`, `played`); the list, the scan, the polling and the refusal rows are shared. `pageAtvPicker()` is the page variant: one popup, fixed to the viewport, solid (no `backdrop-filter`), placed by `atvAnchorPlace` under or over the tapped button on the side with more room, rows 72 px as in the player. The start place is `atvSavedPosition(state, path)`: the unfinished file's saved `pos:<path>` by the same rules as the player (`atvHandoffPosition`), else 0. On success the row says "Playing on <name>" (`atvPlayedText`), `favorite-on` plays, and the popup closes after `ATV_DONE_BEAT_MS` (1600 ms); the page, the route and the player are untouched. A refusal keeps the popup open with its line and the error sound. The scrim closes on the click, not the press, so the click that ends a tap never lands on the card under it. A page change (`hashchange`), a scroll, a resize and Escape close it. The scan and play limits are still `ATV_SCAN_MAX_MS` (45 s) and `ATV_PLAY_TIMEOUT_MS` (50 s). The HTTP contract of the two endpoints is unchanged.
- **Where the buttons are.** The movie row is [Play | Restart | Apple TV | AirPlay]. Apple TV and AirPlay are icon-only squares, and Restart is a square too except on a tall screen (portrait, 700 px and wider) where it keeps its word. The square is `--sw`: .73 of the row height by default (landscape), 58 px on a phone in portrait (520 px and narrower), the row height on a tall screen. That keeps Play wide. Measured (Play, Restart, Apple TV, AirPlay): 264x92, 207x92 (with its word), 92x92, 92x92 at 768x1024; 190x120, 88x120, 88x120, 88x120 at 1024x768; 144x88 and three 58x88 at 390x844; no overlap, the smallest target 58 px. Each episode card has Apple TV then AirPlay in its bottom-right corner, 56x56 each, inside the card and clear of the text at all three sizes.
- **Score pills.** The pills at the end of the movie page's facts line are one size step up (font a quarter larger, padding 6/20 px, was 4/16) and centred by `.factchips`, a `1lh`-tall flex box that holds them. Height 34 to 44.5 px at 768x1024 and 390x844, 41.8 to 54.25 px at 1024x768. The pill centre against the facts text centre was +5.53, +1.93 and +0.28 px and is -0.01, 0 and 0 px. The search-result chip keeps its size.
- **The footer toggle on Home only.** Off Home `.dock` is `visibility: hidden` with a zero height and `#dock` is `inert` (`dockInert(view, searchOpen)` in `lib.js`; `setView` and `syncDock` in `app.js` are the only writers). Measured: 768x0 on a movie page and a show page at all three sizes, 768x79.95 on Home before and after (1024x98.39, 390x75.98). The pages' bottom padding no longer includes `--dock`, so no empty strip is left. `display: none` is not used: it ends the toggle's animations and the first-load pop-in of #49 (`toggle-pop`) played again on every return to Home (measured), so the hidden state keeps the element laid out at zero height instead.
- **The selected tab.** `.toggle button[data-tab]::before` is `linear-gradient(180deg, #fff, #cfcfd6)`, the selected label is `#000` (13.55:1 against `#cfcfd6`, 21:1 against the white end; the brief asked for 7:1), and the selected emoji is darkened with `grayscale(1) brightness(.35)` because an emoji is a colour glyph and ignores `currentColor`. A flat `brightness(0)` turned the television into a black square, so the filter keeps its detail. The unselected tab, the dark blurred container, the pill, the sizes, the pop-in and the press are as before.
- **The episode card.** `.eplink` takes `--card-bg` (`#5845ac`, opaque) and `--card-shadow` (a 1 px ring, a tight `0 2px 4px`, and a wide `0 16px 30px -6px`). The contrast of the card fill to the page went from 1.45 to 2.27 (768x1024) and 2.25 (390x844), 2.31 at 1024x768 after (1.55 to 1.56 times; no card was in view in the 1024x768 before capture). Title, facts and the gold Continue line on the card are 7.3, 4.97 and 5.08 to 1 (all at least 4.5). The `.ep` box is `--ep-pad` (40 px) wider than the card so `content-visibility: auto` does not clip the shadow (reach 16 + 30 - 6 = 40 px), and it has `pointer-events: none` so the wider box takes no tap; `.eplink` and the buttons take it back. Radius, accents and content are as before. No blur on the card.
- **Tests.** 11 new in `tests/lib.test.mjs` (glyphs, `atvSavedPosition`, `atvAnchorPlace`, the sent row, the shared popup machine, the buttons and their sizes, the pills, `dockInert`, the hidden footer, the selected tab, the card) and ten older static assertions moved to the new class names and structure (#33, #34, #36, #67, #68, #82, #105 twice more). Suite 316 of 316 (305 before). The earlier player proof (`2026-12-12-apple-tv-handoff-ui/proof.mjs`) still passes 96 of 96; the new proof passes 123 of 123.
- **Decisions, each reversible.** The page buttons open on the click, not the press (a finger that starts a scroll on a card must not open a popup); the player's button still opens on the press. The footer is hidden by visibility and a zero height, not `display: none` (above). AirPlay on the movie row lost its text label (it is icon-only like Apple TV) so that four buttons leave Play its room. The Apple TV box is taller than the first draft (above). The popup's start place is the saved place for the file the button belongs to (the file Play would play on the movie page, the episode's file on a card).
- **Not proven.** A small finger's first-time hit on the new buttons, the real sounds, how the popup reads over the real screen, and that an Apple TV starts the film at the saved place. Bug #110 (a play to the Bedroom Apple TV that did not start) is separate and not touched.

## The Apple TV badge, a player that lets go of what it held, a quiet page under it (5.65.0, #112)

Owner, 2026-12-12: "the appletv icon you chose is terrible. cant we use an apple logo and lowercase tv to indicate appletv?! just use a roundrect with (apple)tv!" and then a reference image ("use this"). Numbers are from Playwright WebKit (`claudedocs/research/2026-12-12-player-tighten/`: `measure.mjs` for the counts and latencies, `close-controls.mjs` for the close buttons, `verify-covered.mjs` for the covered page; the table is `results/summary.txt`, before = the 5.64.0 files, after = 5.65.0). The README there lists what was not measured.

- **The badge.** `ICONS.appletv` is a new entry kind, `['layers', [[path, fill, stroke, strokeWidth], ...]]`: each layer carries its own paint, and `icon()` draws one `<path>` per layer (the other kinds still draw one path painted with the page's `currentColor`). The badge layer is a squircle 22 of 24 units wide (rim included) in `#1c1c1e` with a `rgba(255,255,255,.28)` rim 0.6 unit wide; the glyph layer is the apple, its leaf, a lowercase "t" and a "v" in `#e8e8ed`, four closed shapes at 1.15 times the traced pair size (the pair is 72 percent of the badge width in the reference; the badge still reads at the smallest real size). Both paths are traced from the owner's image by `icon/trace-appletv.mjs` (potrace; the reference PNG and its sha256 are in the research folder), so the strings reproduce. Real sizes: 38 px (player, 64 px button), 30 px (episode card, 56 px button), 40 px (movie row). Proof screenshots at the three places in both orientations: `screenshots/icon-*`.
- **Close buttons.** The listing (`results/close-controls-*.json`) finds one close control in every state the page can show (paused, playing with the bar shown, bar hidden, Apple TV popup open): the player's own round button. The page's round back button under the player was covered at 5.64.0 (an `elementFromPoint` at its centre was inside `#player` in every state) and is `visibility: hidden` now. No second DOM control exists, so the second round control the owner sees on the iPad is almost certainly Safari's own exit-fullscreen control for the stage's element fullscreen (`enterFullscreen`), which page code cannot draw or hide and Playwright WebKit cannot show. Fullscreen is unchanged; keeping it or dropping it is the owner's call. Magic mode could not be rendered (no camera in WebKit under Playwright).
- **A closed player is freed.** Each player gets one `AbortController`; the listeners it puts on window, document and the video take its signal and the one `stop()` (called by every leave path: the close button, Back, the Apple TV hand-off, a second play link, a hash change) aborts it, disconnects the stage's `ResizeObserver` and releases the `window.__kmMagic` debug handle. Over 20 open/close cycles, detached listeners went from 43 to 860 (a retained player tree per open) to 0, ResizeObservers from 3 to 22 to 2, and 20 of 21 `<video>` elements were collected after a forced collection (0 of 21 before); window, document, other listeners, intervals, timeouts, rAFs and connected DOM nodes were flat at both builds (nodes differ between the movie page and the show page, 174 and 432 after, and are flat within each). Five send-to-TV cycles: detached listeners 49 to 245 before, 0 after. A second play link now saves the first film's place before it replaces the player.
- **Nothing runs under an open player.** The tilt and shake sensors (`applyWobble`) are off while a player is open and on again on close: with sensor events at 60 Hz the page ran 50.3 animation frames a second under a playing film before, 0 after; the two sensor listeners are removed while the player is open. The covered page is `visibility: hidden` (`body.playing > :not(.player):not(.airv)`), so it is not painted and takes no hit; its layout and scroll are as they were, and closing still returns the page at the top (`unlockPage`, unchanged).
- **The box is left alone while a film streams.** `runSync` returns early while a film plays (`streaming()`): 4 requests to the box in 32 s of playback before, 0 after; the position is still saved every 10 s to this device (localStorage writes in those 32 s: 14 before, 8 after) and a pause, the end and the close each ask for a sync, so it catches up at once. `timeupdate` itself costs nothing found: 127 events in 32 s and no per-event write.
- **The Apple TV popup opens with rows.** The popup starts from `atvKnown.devices` (the last list the page saw, shared by the player's popup and the page's popup) and paints as soon as the cached list answers instead of after the scan's answer too; one plain `GET /state/v1/atv/devices` (the cached list, never a scan) a few seconds after boot fills it for the first popup of the visit. With a box whose scan takes 900 ms the rows were visible at 1816 ms (median) before and 4 ms after; the popup itself opens in 3 to 4 ms at both.
- **Tap latency.** Medians while a video plays, tap to the first changed state: play/pause 2 before, 1 after (p95 4, 3), seek bar 0 and 0, Apple TV button 2 and 2, mute 1 and 1; all p95 under 6 ms, well inside the 100 ms line. The close button to the player hidden got slower in this headless run, median 4 to 8 ms (p95 11 to 13), because the page under it is painted again.
- **Tests.** 317 in `tests/lib.test.mjs` (316 before; one new test pins the session signal, the observer, the sensors, the covered page, the stream gate and the cached popup rows; five older pins moved to the new source shapes). The appletv test now pins the two layers, the colours, the rim and the glyph pair.
- **Not proven.** How Safari draws the exit-fullscreen control on the iPad, real touch latency (the palm-rejection click guard is untouched and unmeasured), real sound, how the badge reads on the real screen, a magic open/close cycle, and the Pi's Wi-Fi under a real stream.

## Detail page headers and the two-row player title (5.66.0, #113)

Owner, 2026-12-12: "show and movie detail page headers continue to be a mess... just far too disjointed among many elements". The numbers below are from Playwright WebKit at 768x1024, 1024x768 and 390x844, on the commit before this work and on the final code (`claudedocs/research/2026-12-12-detail-headers/`: `before.json`, `after.json`, `summary-before.txt`, `summary-after.txt`, 24 page cases and 15 player cases per run).

- **One header for both pages.** `.dhead` is a grid: the poster at the left (`art`), the info column (`.dinfo`: the title with its heart, then one facts line) over the action row (`.dact`). On a phone in portrait the action row takes the header's whole width under the poster and the info column. The old `.showhead`, `.showinfo`, `.moviehead`, `.movieinfo`, the negative margins (`--hdr-l`, `--hdr-r`, `--lead`), the movie page's fit-to-screen block and the container queries on the PLAY row are gone.
- **Rule 1, nothing overlaps.** The page content starts at `--ptop`, one `--u` under the row of the fixed Back and Search buttons. Overlap with the poster, title, facts, actions or controls row: 20 of 24 cases before, 0 of 24 after.
- **Rule 2, one left edge and one right edge.** The poster, the controls row and the first card (the movie: the poster and the actions) start on the page margin; the controls row and the grid end on it. Left edge in agreement: 2 of 24 before, 24 of 24 after. Right edge: 12 of 24 before, 24 of 24 after. On the movie page the list of other files starts at the actions' left edge and ends on the margin (3 of 3).
- **Rule 3, the facts.** `factLine(parts)` in `app.js` is one `p.meta.facts`: the score (star, number, Rotten Tomatoes percent) first, then the year or the seasons and episodes, then the runtime and rating. Each fact is a no-wrap flex item (`.fact`); the dash between two facts is a `::before` that hangs in the `column-gap`, and the box clips the dash of a fact that starts a line, so no line ends in a dash and no fact breaks inside itself. No pills. Whole and plain: 4 of 24 before, 24 of 24 after.
- **Rule 4, the buttons.** One yellow primary (`.mplay`, `.resume`, `.rnd` as the primary): PLAY over a second line (the episode code from `episodeTag(rec, path)` in `lib.js` on the show page, "at 1:01" on the movie page), at most 420 px wide, the label wraps and never ends in an ellipsis (`scrollWidth` over `clientWidth`: clipped in 17 of 24 cases before, 0 of 24 after). Restart, Apple TV, AirPlay and Random are icon squares of one size, `--sw` (52 px on a phone, .85 of the row height elsewhere; 52 px is the smallest button measured). Restart is `hidden` unless there is something to restart (it was faded at opacity .38; 0 of 3 hidden before, 3 of 3 after). Random shows its word only when it is the primary.
- **Rule 5, the controls row.** On the show page the season buttons (left, scrolling sideways inside their own area) and the sort control (right, fixed) are one `.ctrl` row on the grid's margins, `--u` under the header, directly above the grid (`#show .tiles` starts `--u` under it). In agreement with the grid's margins: 0 of 12 before, 12 of 12 after.
- **Rule 6, one spacing unit.** `--u` is `clamp(14px, 2vw, 16px)` (15.4, 16 and 14 px at the three sizes). Every gap between the header's items, and between the header, the controls row and the list, is one `--u`. The largest gap was 104 px (768x1024, short title) before; it is at most 29.4 px (under two units) in every case after. The info column and the action row stay together beside a taller poster (the info row is `align-self: end`, the action row `align-self: start`).
- **The title.** The `h1` size is the base `--fs-dh1` or smaller, from the title's length (`--len`, set by `titleWithHeart`) and the info column's width (`cqw` units), never under 22 px. Lines: 12 of 24 cases at three lines or fewer before, 23 of 24 after. The open case is Narnia on a 390 px phone in portrait: 4 lines at the 22 px floor.
- **The first episode row at 1024x768.** The top of the first card is at 456 px (short title) and 499 px (the long ones, was 678 px for the longest title), so at least 269 px of it show without scrolling.
- **Rule 7, the player title.** `.ptitle` clamps at two lines. The names are one text node in `.pnames` (a `-webkit-box` clamp counts only one run of text); the episode code is a separate `.pt.keep` no-wrap item after a dash, so it is never cut. The title box is absolutely placed, so the player's buttons do not move. Rows: 1 for every title before (an ellipsis for 12 of 15 cases), at most 2 after (the long titles use both, the short ones one); the code is whole in 9 of 9 cases; the controls' positions are the same with a 1-row and a 2-row title in 15 of 15 cases (within 0.6 px, the width of the pop-in settling).
- **Tests.** `episodeTag` has assertions in `tests/lib.test.mjs`, and the static assertions that pinned the old header rules now pin the new ones; none were deleted. Suite 317 of 317 once merged with the #112 work (the header work alone was 316 of 316).
- **Decisions, each reversible.** The show poster is modest (15 vw, 18 vw on a portrait iPad, 24 percent of the width on a phone) so the first episode row shows; the movie poster is larger (31 to 34 vw, at most 420 px). The other files of a movie sit in the info column under the actions, so their left edge is the actions' left edge, not the poster's. A show that was never played has Random as its gold primary.
- **Not proven.** Real touch on an iPad, the real fonts at the real sizes, the container-unit title fit on a real Safari, and the real AirPlay and Apple TV buttons (the sheets are mocked in the proof).
