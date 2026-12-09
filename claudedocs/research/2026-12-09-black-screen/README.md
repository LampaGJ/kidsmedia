# Black screen after v5.1 (bd86757): diagnosis, hardening, evidence

Owner report (2026-12-09): "loading kidsmedia.local seems broken. shows only black". Build 27f42fe is deployed back; nothing here was deployed.

## Verdict, plainly

- **I could not reproduce a black page.** Not on iOS 26.5 or 27.0 Simulator Safari, not with Reduce Motion on, not with `@property`, `linear()`,
  `animation-timeline`, `color-mix`, `Object.hasOwn` and `AudioContext` removed. I have no iOS 16 to 18 runtime installed
  (`xcrun simctl list runtimes`: only 26.5 and 27.0), and I did not run the installed home-screen (standalone) mode, so those two stay untested.
- **What I did reproduce, on real iOS 26.5 Safari:** bd86757 dies completely when any file it imports is from another build. The page then
  shows only the static HTML (purple background, search button, footer, "Getting the shows ready...") and never loads a poster. That is a dead
  app, but it is purple with text, not black. Whether the owner's "black" is that state seen on a different device or something else
  (a crashed web process, for example) I cannot tell from here.
- **Cause of the dead app, one sentence:** `web/app.js:13-14` (at bd86757) statically imports new names from `./lib.js` and the whole of
  `./sfx.js`, and `web/sfx.js:9` imports `./lib.js`, so one stale, missing or failing file among them makes the module graph fail to link and
  nothing in `boot()` (`web/app.js:977` and `:1035` at bd86757) ever runs; `index.html` has no fallback for that.
- **Needs an older iOS to show?** The failure I reproduced does not need an older iOS: it needs only a mismatched file. A real older WebKit
  adds two untested risks (no `linear()` before 17.2, no `@property` before 16.4); the CSS has fallbacks for both, and the emulation below shows
  the page still renders without them.
- **Why a mix is possible although nginx sends `Cache-Control: no-cache`** (`rootfs/etc/nginx/sites-available/kidsmedia`, `location /`):
  `no-cache` means revalidate, and a browser can skip that on a history navigation, in a restored home-screen app, or through a proxy.
  `deploy.sh` also runs `rsync -a --delete` over the live tree file by file, so for a few seconds a Pi can serve new `index.html`/`app.js` with an
  old `lib.js`. I did not observe either on the Pi; they are the routes by which a mix could reach the owner's device.
  The Pi at the time of this work serves 27f42fe: `/sfx.js` is 404 there, `/app.js` 62,407 bytes.

## What I ran (all rows are iOS Simulator Safari; layout and logic are sim-authoritative, timing and memory are not)

| # | Environment | Build and condition | Result | Evidence |
|---|---|---|---|---|
| 1 | iPhone 17 Pro, iOS 26.5, Safari 26.5, in-Safari, portrait | bd86757, real library.json (129 posters) | renders, 12 resource-error events (poster 404s on my local art dir), no script error | screenshots/01-bd86757-sim-ok.jpg |
| 2 | same | bd86757 app.js + 27f42fe lib.js | `SyntaxError: Importing binding name 'sfxGain' is not found.`, 0 cards, "Getting the shows ready..." forever | screenshots/02-new-app-old-lib-stuck.jpg |
| 3 | same | Reduce Motion on (`defaults write com.apple.Accessibility ReduceMotionEnabled`) | renders, `--spd` is 1 (the reduced block took effect) | not kept (same as row 1) |
| 4 | same | bd86757 CSS with `@property`, `linear()`, `view()`, `color-mix` stripped; `Object.hasOwn`, `AudioContext` deleted | renders, 129 cards | not kept |
| 5 | same | favorites seeded in `pref` state, TV Shows tab | renders | not kept |
| 6 (S1) | same, own server that caches `lib.js` for 1 h | load build 27f42fe, then bd86757: **stale cached lib.js** | same SyntaxError, dead app: the real failure mode | screenshots/03-S1-stale-cached-lib-stuck.jpg |
| 7 (S2) | same | fixed build, same stale cache | boots, 129 cards: `lib.js?b=5.1.1` is a different url, so the stale copy is never used | harness log |
| 8 (S3) | same | fixed build, old `lib.js` cached under the same `?b=5.1.1` url | SyntaxError, watchdog re-fetches with `cache: 'reload'`, reloads once, boots, 129 cards; server log shows `lib.js` fetched again | screenshots/04-S3-watchdog-healed.jpg |
| 9 (S4) | same | fixed build, `sfx.js` answers 404 | boots, 129 cards, no reload | screenshots/05-S4-fixed-sfx-js-404-boots.jpg |
| 10 (S5) | iPad Pro 11-inch (M5), iOS 26.5 | fixed build | boots | screenshots/06-S5-fixed-ipad.jpg |
| 11 (S6) | iPhone 18 Pro, iOS 27.0, Safari 27.0 | fixed build | boots | screenshots/07-S6-fixed-ios27.jpg |
| 12 (S7) | iPhone 17 Pro, iOS 26.5 | final fixed build | boots, glow behind the posters intact | screenshots/08-S7-fixed-final.jpg |

Label test (WebKit-only versus universal): a missing export fails the module link in every engine that implements ES modules, so this is
**universal**, not WebKit-only; I did not run a Chromium cross-check because the failure is defined by the ES module spec, not by a WebKit
quirk. The Simulator UA reads `iPhone OS 18_7` on both runtimes (Safari freezes the OS token); the `Version/26.5` and `Version/27.0` tokens are the real ones.

Not reproducible here, so not claimed: the owner's black page, a standalone-mode launch, any iOS 16 to 18 WebKit, real touch and Web Audio
(an `AudioContext` that never resumes only matters after a touch, after first paint), memory pressure or a web-process crash on a real iPad.
`⚠ sim-unverified`: anything about frame rate, memory or jetsam; those need the device.

## A regression I caused and removed before commit

My first hardening put `html { background: #1b1140 }` in an inline style. In real Safari 26.5 that hid the purple glow
(`body::before`, `z-index: -1`): once `html` has a background, `body`'s background stops propagating to the canvas and paints over the glow.
It was visible in the screenshots. The inline style is now on `body`, and `tests/lib.test.mjs` fails if `html` gets a background in `index.html` or `app.css`.

## What changed (web/ only, plus the test and the doc)

1. **One build id** `5.1.1` on `app.css`, `app.js`, `lib.js` and `sfx.js` urls (six places; a test requires they agree). Change it with any file change an old copy of another
   file would break. This is a manual step: nothing derives it from the files, so a forgotten bump leaves the old protection of the watchdog only.
2. **Sound is optional**: `app.js` loads `sfx.js` with `import()` after the page works; `sfx()` swallows every error.
3. **Boot watchdog** (classic inline script in `index.html`): on a script or stylesheet load error, a link error or 12 s with no `window.__kmBoot`, re-fetch all
   files with `cache: 'reload'`, reload once (remembered 5 minutes in `sessionStorage`; with no storage it does not reload, so it cannot loop), else show the
   existing "The shows are asleep" panel. `boot()` has a `.catch` that does the same. My own test harness once looped because it cleared that key on every
   load; the real code does not.
4. **CSS**: inline `body` background before the stylesheet (blank state is the brand purple, not the `color-scheme: dark` black); plain `background` fallback
   right before each `color-mix()` background (3 rules).

## Gates, re-measured at the end

- `node --test tests/lib.test.mjs`: 119 pass, 0 fail (114 before, +5 "black screen:" tests). Mutation check: a differing build id, a static `sfx.js` import, a missing
  `color-mix` fallback, and a watchdog that ignores `__kmBoot` each fail the matching test.
- `python3 -I /tmp/km-work/run-shortcut-tests.py`: `checks=392 failed=0`.

## What the owner should check on the device

1. Open `kidsmedia.local` after the next deploy, then force a fresh load (close the tab or the home-screen app, reopen). If it is not black, note whether the grid shows.
2. If it still is black, tell me which of these you see: all black with no buttons, or purple with a search button and "Getting the shows ready...". The first means the
   page never painted (a crash or a blocked stylesheet); the second means the files mixed.
3. Settings, General, About: the iOS version, and whether the page is opened from the home-screen icon or from Safari. Those two facts decide what I test next.
4. If the page shows "The shows are asleep" after about 12 seconds, the watchdog fired: tell me, because it means something in the file set is still wrong.

## Harness (scratch, kept for rerun)

`harness/probe-head.html` (error and state beacons inserted into a copy of `index.html`), `harness/sink.py` (beacon receiver, port 8124),
`harness/stale-server.py` (serves a root named in a file, caches only `lib.js` for an hour, port 8128).
