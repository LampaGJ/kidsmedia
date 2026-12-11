**Graybeard report: ordering, fail-open paths and load-bearing code (stage 3, HEAD 15864aa)**

I ran no browser. Everything here is code reading and `git log -S` in the scratch copy `/tmp/rt-graybeard-ordering/base`. I also grepped `web/`, `tests/`, `rootfs/` and every `claudedocs/research/*` harness. `tests/lib.test.mjs` would catch none of the new hazards I name (F1 to F8 in section c) unless I say so.

**(a) Per finding (ship, amend or reject)**
- C00 ship. After it lands, no test fails when a kit edit is only half done, so C03 needs its own test.
- C01 amend. Drop `#searchBtn` from the exempt list.
  - The magnifier click handler (app.js:1258) restarts the spoken hint on a second tap.
  - A double tap within 350 ms would then replay the prompt. The lock currently swallows it.
  - Keep `.seg-label, .seg-arrow, .smitem, #tabs button, #sx, .heart, .pill`.
- C02 amend. The palm veto does not reach the player (F1). Also drop the second finger's scroll-block, as ruling 1 allows.
  - Put the palm check before the `.player, .gu, input` early return at app.js:1638.
  - Use a new `palm` flag in `touchStep`, not `multi`, so two-finger taps in the player stay legal.
  - Add `#sscrim` to the veto list, because its click handler closes search and is not in the `closest()` list.
- C03 amend (F5). Four things:
  - app.js:1432 `wait(280, sfx('item-opened'))` mirrors `hero-in var(--dur-page)`, so it must read `--spd-fast`.
  - The raw delays at app.css:872 and 874 (`calc(220ms * var(--spd))`, the input and `.s-x` fades) must move too, or the input appears after the bar has finished widening.
  - tests/lib.test.mjs:1441-1445 only allows `var\(--spd\)`. Widen it to `--spd-fast`.
  - Keep `--dur-menu-out` and `wait(240)` at app.js:1063 on `--spd`.
- C04 amend (F2). `sfxWarm()` fires only on the edge `if (want && !W.on)` (app.js:1332).
  - Switching Tilt to Tilt and shake while `W.on` is true never warms the pool, so the first shake is silent.
  - Boot has the same hole: `applyWobble` can run before `import('./sfx.js')` resolves, with `sfxWarm` still null.
  - Call `sfxWarm()` whenever `W.mode === 2`, in `applyWobble` and in the import's `.then`. `warmShake` is idempotent.
  - Update the test at 1847.
- C05 ship. Place the rule before app.css:728, or after C00.
- C06 amend. The pre-probe signature must use `innerWidth` and each caption's `clientWidth`.
  - Do not read a live caption's computed font-size. Each fit writes an inline `style.fontSize`, so it is not the base size.
  - Keep the `applyScope` trigger. The ResizeObserver does not fire if `#grid` keeps the same size.
  - Make the observer's call the cheap one.
- C07 ship, measure on the iPad first. The forced reflow in `enterCards` is what restarts the entrance animation.
- C08 amend. Paint the seen and resume marks when each tile is built, not afterwards. Land late.
- C09 amend. Same edge problem as C04: the devicemotion add and remove sits on the `W.on` edge (app.js:1332-1340). Mode 1 to 2 never passes through it.
  - Reset the cached `--wx` and `--wy` whenever `removeProperty` runs, or the lean never returns after leaving Home.
- C10 amend. Use `<button id="retry" class="big" onclick="location.reload()">` and delete the listener.
  - `<a href="./">` drops the hash. A deep link to `#/show/x` would land on Home, where `reload()` keeps it.
  - nginx sends `no-cache` for html (kidsmedia-tls:67), so cache revalidation is equal either way.
  - It also avoids the `a[href]` mash lock and the changed element type.
- C11 ship, with the calc-versus-`offsetHeight` test at four sizes.
- C12 ship. Do it in one commit with C02, and update test 1804. Needs the iPad check.
- C13 reject: no breakage mechanism, no gain. The `hidden` attributes in index.html are the pre-script guard, and tests 2978 and 1046 pin them.
- C14 ship. Land first. I re-grepped all nine names: each appears only in the import list or in a comment.
- C15 ship.
- C16 ship. `git log -S` shows `stripKey` was removed in 63a29be and this call site was missed. The `ReferenceError` is thrown inside the `try`, and nothing reads `km.v1.stripmode.*` (grep of web, tests, claudedocs).
- C17 ship. `KEYS.lastPick` is not in `migrateOnce`, which reads five keys without it (app.js:1586).
- C18 amend. Keep `togglePopWanted`.
  - It is the oracle for the ES5 head script at index.html:19. The test at 2056-2064 runs that script in `vm` and compares answers.
  - Deleting it removes the only drift guard on a first-paint script.
  - `roundedPolygon` is safe to delete: one trivial assertion at 1316.
  - Order after C14 and O04.
- C19 amend. Land last, and each moved comparison must still run.
- C20 amend. Keep the names `PLAY_SHIFT` and `PLAY_GROW`, or update the comment at tools/make-icon.py:23. The icon script mirrors them.
- C21 ship.
  - I scanned for class producers by string, template string, `classList.add`, vendor bundle light DOM and secure.html.
  - Only app.js:1063 adds `closing`, and only to `.tmenu`, so `.player.closing` is dead.
  - `.chips` has no producer; only `.chip` does.
  - Above-kit rules now. Kit parts after C00.
- C22 amend. Line 108's `#fff` is dead only while two later rules stay.
  - Kit line 912 (`background: none`) must stay.
  - `.toggle button[data-tab]::before { background: #fff }` must stay.
  - Rewrite test 3066 to assert both. Do this item last.
- C23 ship. The new base ring is visible only under keyboard focus modality. The `.sbar input` rule at app.css:144 beats `:focus-visible`, so the search field is safe.
- C24 ship. Nothing queries `[data-slot=cutout-controls]`, no positional selectors target `.pctl` children, and no harness uses `.pcut`. `.pcutbtn` is a different class.
- C25 ship.
- C26 amend. Two evidence harnesses call `lib.stripFit(kinds, ...)` with the old signature: `2026-12-09-notch-spacing/spacing.mjs:29` and `2026-12-09-play-size/spacing.mjs:35`. They would silently produce NaN. Update both or note them as historical.
- C27 ship. I checked rootfs, tools, shortcuts and the deploy scripts.
- C28 ship.
- C29 amend, land last. The `wasHidden` and `visibleMs` constants sit on a branch that only runs on a real iPad Shortcuts hop (secure.html:156, a new tab with no sessionStorage). Playwright cannot cover it, so it needs a device walk.
- C30 amend (F3). Make `setView` write only `data-view`, `S.under` and the three `hidden` flags. Do not have route's home branch call `showHomeView()`.
- C31 ship. The `ICONS85` test slice evaluates the merged table fine. Dynamic keys are only `SORT_ICON[...]` and `MENU_ICON[...]`, and neither reaches `screen` or `caret`.
- C32 ship. Keep the name `window.__kmRefresh`: eight harnesses overwrite it to intercept pull-to-refresh.
- C33 ship, together with C18 and C19.
- C34 reject (F6). `claudedocs/research/2026-12-10-magic-player/magic.mjs:96` is a consumer of `km:magic-save`. Without the dispatch its `window.__saved` stays empty. No gain on responsiveness.
- C35 ship.
- C36 ship.
- C37 ship.
- C38 ship, one commit per file.
- C39 ship. Check the library for duplicate titles, since the old comparator never returned 0.
- C40 ship, only while touching those lines.
- C41 ship.
- C42 reject (F4). Eight harnesses set `--spd` at runtime and rely on `spd()` reading it live. Examples: `2026-12-09-notch-top-padding/flow-first.js:10`, `footer-notch-pull/scripts/pull-back.js:7` and `pop.mjs:14`.
  - A cached value leaves `wait()` timers at 2x while the CSS runs at 8x or 12x.
  - If it must be done, read at most once per animation frame, not once per module.
- C43 amend. `decoding: async` and `fetchpriority` are untestable on the Mac. Drop line 422 only after an iPad check. The `try/catch` removal is fine.
- C44 ship. The hero, mini, hit and episode tiles are all attached in the same task as their creation. Anything built detached and attached later would stay at opacity 0.
- C45 ship last, one file per commit, keeping the slice anchors.
- C46 ship last.
- O01 amend. Do not move the scrim removal off pointerdown: the comment at app.js:1061 ("page is live at once") and the `.tscrim` entry in `pullMayStart` depend on it. Set a short-lived flag in the dismissing pointerdown and let the capture click handler drop the next click.
- O04 ship first. Add a test that every name `app.js` and `sfx.js` import exists in `lib.js` exports. It guards C14, C18, C19 and C26.
- O02 folds into C06. O03 folds into C21. O05 is harness-only.

**(b) Contests of the verifier's rejections and unverified items**
1. Stale pointer id (efficiency#11, simplification#3): flag-unverified, not rejected.
   - The verifier's two scenarios remove the element inside its own pointerdown.
   - They did not cover a tile removed while a finger is held on it.
   - `renderStrip` replaces `.mini` tiles when a sync lands (`refreshFromState`) or when `ResizeObserver(#sortHost)` fires, and the 450 ms hold keeps a finger down on one.
   - If the id sticks, `tapAllowed` is false for every later tap and the app looks dead until reload.
   - Cheap guard: before the `down` step, reset `ts = touchState()` when `e.isPrimary` is true. The UA marks a new touch primary only when no other touch pointer is active.
2. Popover swaps: I agree with the rejection. Another mechanism: the app closes on pointerdown (app.js:1099) and light dismiss acts on pointerup, which would worsen O01's click-through.
3. Wand deferral (responsiveness#4): low risk. `start()` already awaits `magicModule()` (app.js:722) before the camera request, so a one-frame deferral adds no new async boundary. It still needs a device.
4. The `d.switched` merge rejection stands. `migrateGuest` sits between the two blocks.
5. The `--ring` fix is accepted (C23).

**(c) Own findings**
- F1 (C02). The click lock returns early for `.player, .gu, input` (app.js:1638).
  - Today the palm's non-passive touchstart cancels the synthesized click for every target.
  - After the passive change, a palm on Close, the big Play or the wand in the player clicks through.
  - No test catches it. Test 1807 still matches its regexes.
- F2 (C04, C09). `applyWobble` edge-triggers on `W.on` (app.js:1332), so mode 1 to 2 and the boot race skip both the shake warm and the devicemotion add.
- F3 (C30). Route's home branch calls `renderStrip` only `if (prev !== 'home')`, after `scrollTo(0, 0)`. `showHomeView` calls it unconditionally and never scrolls.
  - Calling `showHomeView()` from route renders the strip twice when `prev !== 'home'`.
  - It also renders once at boot, when `prev` is `'home'` from the HTML.
  - That risks a second `arriveStrip` and a rect read before the scroll.
- F4 (C42). Cached `spd()` breaks the runtime `--spd` override used by eight harnesses.
- F5 (C03). The three omissions listed under C03 above. Test 1441-1445 would fail.
- F6 (C34). `magic.mjs:96` listens for the event.
- F7 (C10). `<a href="./">` drops the hash, which `reload()` keeps.
- F8 (C18). `togglePopWanted` is the drift oracle for index.html:19.
- F9 (C03, harnesses). The 2026-12-09 harnesses set `--spd` to compress time. The five fast tokens will no longer compress under them. Those scripts are historical, but anyone re-running them will see slow menu, search and page transitions.

**(d) Ranked order**
- Land first, in this order:
  1. O04 (link test).
  2. C14, then C15.
  3. Dead code: C16, C17, C24, C25, C27, C31, C35, C36, C41.
  4. C10 amended, C23, C21 (above-kit part).
  5. C00.
  6. C02 and C12 in one commit, amended.
  7. C01 amended, C05, C11, C04 amended, C06 amended, C32.
- Land last, each as its own commit:
  - C03 (its own commit with the `wait()` timers and test changes; reverts alone). Skip C42.
  - The lib.js chain in order C26, C18, C20, C33, then C19.
  - C22's line-108 edit.
  - C07, C08, C09 and C43/C44, each only after an iPad measurement.
  - C28, C37, C38, C39, C40, C45, C46.
  - C29 only with a device walk.
- Do not land: C34, C42 as written, C13. Keep stale-pointer rejection (b1) open and add the one-line `isPrimary` guard if the owner wants it closed.

**(e) Closing judgment**
The dead-code, import, `stripKey`, ICONS and dead-CSS findings survive my search for dynamic readers. Two things in the diff-heavy findings are not behaviour-preserving as written: the palm-passive veto stops at `.player` (C02), and C03's retarget leaves timers, delays and a test regex on the old token. C04, C09 and C30 break on edge-triggered or double-called ordering. C34 and C42 break evidence harnesses. Land the safe deletions behind the link test first, then the amended input-path changes, and keep `--spd-fast` as the last, separately revertable commit.

Key files: `/Volumes/Local Files/Projects/kidsmedia/web/app.js` (lines 1258, 1332, 1432, 1638), `/Volumes/Local Files/Projects/kidsmedia/web/app.css` (872, 874, 912), `/Volumes/Local Files/Projects/kidsmedia/tests/lib.test.mjs` (1441-1445, 1804, 1847, 2056-2064, 3066), `/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-10-magic-player/magic.mjs` (line 96).