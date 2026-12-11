# Simplify-redteam arc: the KidsMedia web UI (2026-12-10)

Shared brief. Every agent in the arc reads this first. The repo is `/Volumes/Local Files/Projects/kidsmedia`, branch `feat/web-ui-and-library`, HEAD `15864aa` (build 5.54.2). Evidence for the arc goes in this folder.

## Why

Owner, 2026-12-10, verbatim: "controls now seem unresponsive lets /simplify-redteam to strip out unnecessary js and rely more on bare html and css"

Two goals, in this order:

1. Find out why the controls (buttons, the sort control, search, the TV Shows / Movies toggle, recents tiles, the player's controls, hearts, back buttons) feel unresponsive on an iPad, with measured numbers. Fix the cause.
2. Replace JavaScript with plain HTML and CSS where the behaviour is the same, so there is less code that can lag or break.

Pace ruling (owner, 2026-12-10, verbatim): "we should be able to do all this work more rapidly--lets take swags rather than being totally by the book". Take best guesses, keep moving, list the guesses.

## Target

In scope: `web/app.js` (1731 lines), `web/lib.js` (1617), `web/app.css` (1018), `web/index.html` (110), `web/secure.html` (413), `web/secure-state.js` (195), `web/sfx.js` (157).

Out of scope, do not touch or report on: `web/vendor/magic/` (a committed, generated build of ../cutout), `tools/`, `rootfs/`, `shortcuts/`, `web/ca/`, `docs/` (except where a finding needs a docs line), the Pi, nginx.

## What the app is

A no-build vanilla JS PWA for small children, iPad first, iPhone second (iOS and iPadOS 26 Safari; the owner tests on a real iPad and in Safari's responsive design mode). Served as static files by nginx from a Pi Zero W: every byte of JS is parsed by a slow client and every handler runs on a child's finger. There are no frameworks and no bundler; keep it that way.

## Shipped behaviour that must survive (the owner asked for each)

- Home: poster grid, the TV Shows / Movies footer toggle, the sort control (A-Z, Year, Score, Duration + direction), the search bar that expands full width, favourites row, the recents notch (vertical posters, a Play triangle, long-press menu: Play / Restart / Random), the black top band and the notch arcs, pull to refresh, per-device profiles (device fingerprint, no sign-in), hearts at show level.
- Show and movie pages: two-column header on landscape, season filter buttons, episode list with stills, Random, Resume, Restart, AirPlay, the heart on the title.
- Player: one stage (video, camera slot, controls layer), custom big controls, inline playback everywhere, fullscreen on the stage, AirPlay on the real video, resume positions, the shake-to-random-play and the tilt wobble (deviceorientation), magic mode (wand, camera, cutout controls, saved scenes).
- Sounds on taps and transitions (preloaded), motion that the owner asked to be playful and slow, child-proofing against stray gestures (zoom, long-press callouts, text selection, rubber banding).
- `/secure`: the four-card setup page and its flow.

A simplification that loses one of these is a regression, not a cleanup.

## Constraints on a "HTML and CSS instead of JS" swap

- Name the minimum Safari version each CSS or HTML feature needs. The owner's devices run iOS 26; anything that works in Safari 17.4 or newer is acceptable, anything newer must be named.
- The replacement must behave the same on a touch screen, including the press feedback, the 450 ms long-press and the sounds that go with it. If a sound or a long-press is what the JS is for, the JS stays.
- Do not suggest a library or a build step.

## Tests

`node --test tests/lib.test.mjs` runs 286 tests in about a second. Many of them assert facts about the source text of `web/*.css`, `web/*.js` and `web/index.html` (regular expressions on the files). Any finding that removes or rewrites code must name the tests (file:line) that would have to change, because the suite is the safety net and a rewritten test must still prove the same rule.

## Silence

The owner heard sounds from test runs and was upset. Every Playwright WebKit context you create must call `quiet(context)` from `claudedocs/research/_harness/quiet.mjs` right after it is created. The WebKit harness used before is `claudedocs/research/2026-12-10-magic-telemetry/network.mjs` (a dev server, a context, quiet, requests); `claudedocs/research/2026-12-10-magic-presets/scenes.mjs` shows the player flow. Playwright comes from `../cutout` (`playwright-core`). The iOS Simulator is off limits.

## Rules for Stage 1 and the other review stages

- Read-only. Do not edit any file of the repo, do not run `git add`, `commit`, `checkout`, `stash` or anything that changes the tree. Read-only git (`status`, `log`, `diff`, `show`, `grep`) is fine. The only files you create go in this folder.
- Write your result as one JSON file in this folder (name given in your prompt), and send a SHORT final report: the path, the counts, the three most valuable findings.
- Every finding: `file`, `line` (range), `summary` (one line), `cost` (low, medium, high), `edit` (the concrete proposed edit), `tests` (the tests that would change, as file:line), `behaviour_risk` (what could break), `confidence`. A clean area is a valid finding: say so in `clean_notes`. Do not invent findings.
- Comments you propose describe current behaviour only: no ticket numbers, no "used to do X".

JSON shape:

```json
{"reviewer_id": "...", "findings": [{"file": "web/app.js", "line": "100-120", "summary": "...", "cost": "low", "edit": "...", "tests": ["tests/lib.test.mjs:123"], "behaviour_risk": "...", "confidence": "high"}], "clean_notes": ["web/sfx.js: reviewed, no findings"]}
```
