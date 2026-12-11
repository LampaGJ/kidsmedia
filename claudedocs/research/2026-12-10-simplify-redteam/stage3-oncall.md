**Oncall regret-potential triage of the simplify-redteam stage 2 verdict (HEAD 15864aa, 47 confirmed, 9 rejected groups, 5 own finds)**

Method: read-only. I read the verdict, BRIEF, RULINGS and stage1-bare-html-css, plus app.js:40-62, 196-296, 755-790, 1050-1164, 1268-1360, 1405-1450, 1500-1731, sfx.js:78-157, lib.js:1395-1445, and the app.css kit and focus rules. Nothing below was run, so every claim about the iPad is an inference. Bucket tags: [ship] = ship-it, [churn] = churn dressed as cleanup, [PAGES] = will page someone.

**(a) Per finding**

- C00 ship [ship]. Land first. In the same commit, mark the claudedocs motion.css copy historical so nobody edits it again.
- C01 amend [PAGES as written]. The exempt list is right.
  - Keep the 350 ms lock for the same element tapped twice (`lastEl === t`). The measured losses were sequences: tab A then tab B, sort label then row.
  - A toddler's double-tap on a heart or tab becomes two toggles and a net no-op (heart off again, scope back to all). That reads as unresponsive from the other side.
  - Ship it together with the stuck-id self-heal in (c) O-B, since it is the same function.
- C02 amend [PAGES as written]. Ruling 1 stands; this keeps the invariant it states.
  - app.js:1638 returns before the `tapAllowed` check for `.player, .gu, input`. The player's controls are `onclick` (app.js:428, 468, 474, 476).
  - Today a palm's touchstart `preventDefault` cancels the click everywhere. After the verifier's edit a palm tap in the player goes through: close, bigplay, mute.
  - Stage 1's claim "a palm press is vetoed at the click" is false inside the player.
  - Amendment: check a `ts.palm` flag before the `.player/.gu` exemption (palm only, so the two-finger behaviour stays as is).
  - Also stop trusting "pointerdown before touchstart" (Mac only). Clear the flag on touchend/touchcancel with `touches.length === 0`, not on the next pointerdown. If the order is reversed on iOS, the pointerdown `down` step resets `multi` and the palm tap passes.
  - Deleting the touchmove listener is fine. Pull-to-refresh's touchstart is passive and its touchmove is added only during a pull (app.js:1532-1543).
- C03 amend [ship, with a sound-timing catch]. Owner's ruling 3 is untouched.
  - `wait(280, item-opened)` at app.js:1432 pairs with `.hero hero-in`, which uses `--dur-page`. Retime it to `--spd-fast` or the sound lags about 400 ms behind the picture.
  - No other JS timer mirrors the five tokens: `wait(240)` mirrors `--dur-menu-out`, which stays on `--spd`.
  - `--spd-fast: 1` already equals the reduced-motion value, so skip the reset line.
  - Take C42's idea inside this commit: `spd(token)` reads the computed style, uncached.
  - Needs C00. One commit, so it reverts alone.
- C04 amend [ship]. Warm only when the profile's wobble level is 2, and do not latch `warmed` while it is not.
  - A pref arriving later from the Pi is covered by `applyWobble` (app.js:1335). `applyWobble` can run before the dynamic `import()` resolves, so `sfxWarm` may be unset at boot. Hence the gesture-time check.
  - Worst case is one silent shake sound. The shake still navigates (app.js:1320).
- C05 ship [ship]. After C00. On the iPad, watch the heart's entrance animation (app.css:931) overriding `:active` for its first moments (harmless).
- C06 ship [ship, late]. About 1-4 ms on the Mac. The new signature is no weaker than today's, which also lacks the word set (app.js:213).
- C07 amend, then mostly reject [churn]. The verifier itself says the gain is not assured.
  - The `void offsetWidth` at app.js:270 is the animation-restart idiom for the posters' entrance. Making it conditional risks a silent no-replay of an animation the owner asked for, which no test can see.
  - Keep only "write hidden/sub text when changed". Hold the reflow edit until it is measured on the iPad.
- C08 amend [churn-ish]. Do only the cheap variant (delegated AirPlay handler, cloned SVG).
  - Lazy chunked tile building means blank rows under a fast fling on a Pi-fed list, and it breaks the resume and seen-mark loops. The gain is about 20 ms on the largest show, on the Mac.
- C09 ship [ship, MOVE EARLIER]. See O-D: if wobble is on on the owner's iPad, this is plausibly the biggest goal-1 item after C01.
- C10 amend [PAGES by class]. A plain navigation to `./` is not a reload.
  - Subresource revalidation differs. The panel exists for the stale or broken cache case, which the Mac abort test does not model.
  - Keep reload semantics: attach `onclick="location.reload()"` in index.html's existing classic inline script (no app.js needed), or ship the anchor only after an iPad check.
- C11 amend [churn-ish]. The Mac check ran with safe-area bottom = 0. Ship late, only with a test pinning the calc to the toggle-size rule (no test names `--dock`) and an iPad check of `--sab`.
- C12 amend [churn]. Delete the document-level dragstart and selectstart (app.js:1624-1625) inside the C02 hunk. Keep the per-tile dragstart (app.js:1164): the 450 ms hold on a recents tile sits on iPadOS's drag-lift timing. None of the three listeners block scrolling, so there is no latency gain.
- C13 reject [churn]. The verifier says "optional", the gain is small, and test 2978 pins text. Skip.
- C14 ship [ship]. Must precede C18.
- C15 ship [ship]. First among the lib-graph items. It also makes any future `modulepreload` URL safe.
- C16 ship [ship].
- C17 ship [ship].
- C18 amend [PAGES as an aggregate; see (c) O-E]. Land only after the link-check test exists. Take the CSS-twin-free names first (nextUnwatched, metaLine, nextSort, SORT_KEYS, factsText, roundedPolygon, stripPlacement, pullOffset, PULL_MAX). One commit per name group, with a real WebKit load after each.
- C19 reject for this arc [churn]. About 6.9 KB to move, five test regions to rewrite, and a dropped comparison is invisible by design. Nothing a child sees improves.
- C20 reject for this arc [churn, PAGES-light]. Owner-iterated notch geometry, test tolerance 1e-2, and the verifier did not run it. Only the zero-valued `--nextra`/`--play-dy` terms are provably exact, and removing them alone gains nothing.
- C21 ship [ship]. The rules above the kit go now. The kit parts go after C00.
- C22 amend [churn]. Keep only the dead tokens and the overridden declarations at lines 108 and 226. Do not merge split rules: merging reorders cascade, nobody checked what sits between the halves, and the tests pin the exact text.
- C23 ship [ship]. One iPad glance: programmatic `.focus()` (the tile menu's first row) must not show a white ring after touch. `.tmitem` has its own rule at app.css:534.
- C24 ship [ship, with the dead-CSS batch]. The slot is hidden and the real button exists (app.js:479).
- C25 ship [ship].
- C26 reject for this arc [churn]. It touches the three renderStrip call sites of the owner's most-iterated feature, for no visible gain.
- C27 ship [ship, last]. Delete `voices.html` plus the doc sentence.
- C28 ship [ship, late]. Run the secure tests.
- C29 reject [churn, PAGES-light]. The silence rule is unreachable because the caller feeds it constants, which smells like a deliberate iOS-flow neutralisation. It sits in the Shortcuts-callback flow, which nothing here can run, and gains no child-facing value.
- C30 reject [PAGES by class]. It restructures `route()` around the synchronous `location.hash=...; route()` that lets iOS start the video with sound. No test names these functions, Playwright WebKit has no gesture policy, and the gain is about 20 lines.
- C31 ship [ship].
- C32 reject [PAGES by class]. This is recovery code that runs only when everything else is broken, in ES5 with no test, and the gain is about 15 lines.
- C33 ship [ship, last]. Move a doc block only together with its owning change.
- C34 reject [churn]. Magic mode shipped at 5.53.0 and is still moving, and the window event is a deliberate seam. About 15 lines saved.
- C35 ship [ship].
- C36 reject [churn]. State is synced from the Pi, whose profiles hold shapes the code cannot prove away (migrateOnce and migrateGuest exist). The gain is about zero.
- C37 amend [ship]. Do the four dead properties and the tombstone only. Skip the SVG de-duplication.
- C38 reject [churn]. Thirteen call-site rewrites against regex-pinned tests (2870, 2871, 2923) in the heart and seen-mark path, for tidiness only.
- C39 reject [churn]. The current comparator never returns 0, so equal titles end up in reverse input order. `sortRows` flips them (a remake and its original swap grid slots) for nothing. Drop it unless library.json has no duplicate titles. It is not in the repo, so I could not check.
- C40 amend [churn]. Keep the stray "e" at app.js:768, the `byEvent` write and the empty storage branch. Drop the rest (the sfx fetch/decode merge and `uiObj`).
- C41 ship [ship, last].
- C42 reject as a separate change. Folded into C03 uncached: caching `--spd` desyncs any runtime override (harness, owner tuning) for under 1 ms.
- C43 amend [ship]. Do `decoding: 'async'` and `fetchpriority: 'low'` (a plausible win, unmeasured). Keep `disablePictureInPicture` (app.js:422): it is a belt-and-braces line that probably exists because of an on-device observation, and a PiP window out of the app is a child-proofing break. Dropping the `import()` try/catch is fine.
- C44 reject [PAGES]. A capture-phase document `load` listener never sees an image that loads while detached, so the poster stays at opacity 0. It is silent, visible on every tile, absent with a warm Mac cache, and no string test catches it. The gain is 129 listeners.
- C45 reject [churn]. Comment bytes are the largest byte pile (lib.js 48%), but a diet is not "less JS", ten tests slice comment anchors, and the comments are the repo's design memory. If bytes matter, check the nginx gzip header on lib.js first, which is out of scope here.
- C46 amend [churn]. Ship only "add the six fields to S" and "tests read the build id from index.html". Do not split `initGuard` (the zone in (c) O-F) and do not rename `openMenus` (test 978).

**(b) Contests of verifier rejections and the unverified list**

- **Stuck pointer id (efficiency#11, simplification#3): contest the closure, not the finding.**
  - The verifier's two Mac scenarios show the retargeting case works. The failure that matters is a touch that never reaches `pointerup` or `pointercancel` on `document`: a home-bar swipe, Control Center, an app switch, or a call mid-touch. app.js's own header comment names "swipes from the edge and walks away".
  - Mechanism: the stale id stays in `ts.ids`. The next first finger sees `ids.length === 1`, so it sets `multi: true`. `tapAllowed(ts)` is then false for every `a`, `button`, `.card` and `.ep` click outside the player, silently, until reload.
  - That is the owner's exact symptom, with a probability the Mac cannot rule out and a cost of "app looks dead".
  - Fix (about 3 lines, cannot hurt): passive `touchend`/`touchcancel` on `document`, and `visibilitychange`/`pagehide`/`pageshow`, reset `ts.ids` when `touches.length === 0`. Keep `multi` until the next first finger, as today.
- **Popover swap, native range, sprite, `:active` burst, checkbox filters: agree with the rejection.** The popover reason is concrete: light dismiss acts on pointerup where the app closes on pointerdown. A top-layer plus backdrop-filter swap is iPad-only to judge.
- **Do not reopen `:has()` on body.** No trace supports it.
- **Unverified list:**
  - `content-visibility` on `.card`: do not land. Blank tiles under a fast fling on a Pi-fed grid is exactly the failure Mac cannot show.
  - Wand deferral: do not land without the iPad. The getUserMedia gesture rule needs a device.
  - Search scrim blur: leave it. Needs a real GPU.
  - Startup chain (efficiency#6): relabel as "cheap, pure HTML". A `modulepreload` for `lib.js` is the one markup-only change with a real Pi effect. Land only with C15 done and a test that the preload URL equals the import URL, or you get a second `lib.js` instance.

**(c) My own findings**

- **O-A.** The palm veto's `.player` hole (C02 above). It is the one confirmed finding where the verifier's own amendment, as written, loses a child-proofing behaviour.
- **O-B.** The stuck-id self-heal (contest above).
- **O-C.** C03's `wait(280)` sound desync (C03 above).
- **O-D.** Open fact, one look at `#grownups` on the iPad. Wobble needs https, and the Pi has the local CA installed.
  - If wobble is on on the owner's iPad, `tiltFrame` writes `--wx/--wy` on a grid of about 645 descendants every sensor frame. Stage 1 measured +23 ms on a poster tap with wobble on (rAF gap 19 to 42 ms) and about 15% idle main-thread load, on the Mac. The iPad is likely worse.
  - Then C09 outranks C06 to C08. If it is off, C09 is low value.
- **O-E. Aggregation-derived [PAGES]: the lib.js export graph.**
  - C14, C15, C17, C18, C19, C25, C26, C36, C41, C40 and C34 are each "zero runtime impact", about a dozen commits. One mis-ordered deletion of an export that app.js, sfx.js or secure.html still imports kills the page with 286 of 286 tests green (O04; scratch deletion of `nextUnwatched` fails the whole test file at link time).
  - Make a link-check test commit zero. Assert that every name imported by app.js and sfx.js from lib.js, and by secure.html from secure-state.js, exists as an export.
  - Add a Playwright WebKit smoke after each commit: load index.html, assert no `pageerror` and cards present. The harness already exists.
- **O-F. Aggregation-derived [PAGES]: the tap path.**
  - C01, C02, C12, C46 (the split), the stuck-id rejection and C42 all edit app.js:1618-1643, about 25 lines in front of every touch on a child's device.
  - Their only test net is the regex block at tests/lib.test.mjs:1793-1807, and none of it can be exercised on the Mac (no palm, no iOS touch order, no lifecycle events).
  - Land them as three commits at most, with a single iPad checklist: two-finger scroll, palm in the player, double-tap on heart/tab, first load then backgrounding then tapping, video with sound from a poster tap.
- **O-G. Aggregation: the net is thinned where the code changes.** By the verdict's own lists, well over 40 test line ranges are deleted or rewritten (C00, C02, C03, C12, C18 to C26, C34, C45 and others). Those tests are regexes on source text, so each rewrite weakens the net right where it matters. This is one more reason to stop early.
- **O-H. Aggregation: recovery code.** C10 and C32 both edit the last-resort path in index.html, which runs only when everything else is broken and which no test or owner will exercise. Treat them as one decision: C10 amended, C32 rejected.
- **False-positive note.** My "pages" calls: C02 as written, C44 and the C18 aggregate carry a named mechanism. C30, C32, C29, C20 and the stuck-id contest are class-level or probability-unproven, and the Mac cannot confirm them. I expect that set to be near or above the 20% bound.

**(d) Ranked list**

Land first, in this order (goal 1; the iPad cannot be tested from here):
1. C00, then C03 (amended), then C05.
2. C01 amended plus the stuck-id reset, and C02 amended, as separate commits.
3. C04 and C09. Move C09 up if O-D says wobble is on.
4. C06 with C43's two attributes.
5. One iPad pass: the O-F checklist plus a re-feel of the controls.

Land in a second, quiet batch (goal 2/3), after step 5 and only with the O-E link-check and smoke test:
- C15, C14, C16, C17.
- The non-twin part of C18.
- C21 (above the kit first, kit parts after C00), C31, C25, C35, C24, C23.
- C28, C37 (amended), C27, C33 and C41 last.

Do not land in this arc: C07's reflow edit, C08's lazy chunking, C13, C19, C20, C26, C29, C30, C32, C34, C36, C38, C39, C42 as a separate change, C44, C45, C46's `initGuard` split, `content-visibility`, the wand deferral, and C43's line 422.

Where to stop: at the end of the quiet batch. Everything past it has no user-visible gain and either thins the test net or sits in the tap path, the synchronous play route or the recovery path.

**(e) Closing judgment**

The measured causes behind the owner's complaint are the mash lock (C01) and `--spd` (C03). The rest of goal 1 is small Mac numbers, with the passive-listener change (C02) and wobble (C09) the two plausible iPad-only gains. Most of the other 40 confirmed items are real but valueless on a child's device, and several of them rewrite regex tests in the exact places they change code. I would land the goal-1 batch with the amendments above, the export-graph series behind a link-check test, and stop there, because the remaining regret sits in the tap path and in untestable recovery code.

Files read (all under `/Volumes/Local Files/Projects/kidsmedia`):
- `claudedocs/research/2026-12-10-simplify-redteam/` (BRIEF.md, RULINGS.md, stage2-verdict.json, stage1-bare-html-css.json, stage1-responsiveness.json)
- `web/app.js`, `web/lib.js`, `web/sfx.js`, `web/app.css`, `tests/lib.test.mjs`