Report: Stage 3, completeness-gap audit (oncall and regression reviewers report separately).

**Coverage of this review.** I read the verdict, the BRIEF and the RULINGS in full. Raw-file coverage was by `"summary":` grep only: I read all six stage1 files' summaries and spot-read efficiency#4, efficiency#9 and responsiveness#3. I did not open the blank-0N files, so every blank-id mapping below comes from the verdict's own `source_ids`.
- **Outside-scope greps:** web-file names, `?b=` and `5.54.2` across the repo minus claudedocs, .git and web/vendor. Targeted greps ran over tools/, verify/, rootfs/, shortcuts/, docs/, deploy.sh, provision.sh and bootstrap.sh.
- **Not covered:** file contents of the 4,300 claudedocs files, and provision.sh internals beyond the grep. I ran no tests and changed nothing.

## (a) Verdict per finding

Items not listed are "ship".

- **C00 amend.** Delete only `claudedocs/.../2026-12-09-ui-sounds-and-motion/motion/motion.css`. The sibling `sounds/events.json` is read by `tests/lib.test.mjs:1382`. About 25 other tests read `claudedocs/research/*/results*.json` (lines 2680 to 4035), so "mark historical" must not become a folder delete.
- **C01 ship.**
- **C02 amend.** The click handler returns early for `.player, .gu, input` (app.js:1638) before it checks `tapAllowed`. The old palm `preventDefault` also suppressed the click in the player and in the grown-ups sheet. After the change a palm click reaches the player buttons and the sheet.
  - Fix: check `ts.multi` before that early return, or record the gap as accepted in RULINGS.
  - Also grep the click targets that match none of `a[href], button, [role=button], .card, .ep`, such as `div.tile`.
  - Docs lines 1043, 1046, 1048 and 1049 go stale.
- **C03 amend.** Same-commit edits: `shortcuts`/docs are unaffected, but `docs/web-ui.md:912-920` describes the single `--spd` token. Add a docs line.
- **C04 amend.** The saving is overstated. nginx serves `/audio/` with `Cache-Control: public, max-age=86400` (rootfs/etc/nginx/sites-available/kidsmedia:86-88). After the first visit of a day the 17 clips come from the HTTP cache, so the lasting gain is the 17 decodes (10-14 MB of decoded audio) on every launch. The dev server sends `no-cache` for these, which is why the measurement showed 17 requests. Reword the evidence.
- **C05 ship.**
- **C06 amend.** `responsiveness#3` is miscited here. Its text (stage1-responsiveness.json:43-45) is about applySort, enterCards and `content-visibility`, not fitCaptions. C06's real sources are simplification#4 and efficiency#4(d), so reviewers is 2, not 3.
- **C07 amend.** efficiency#4(a) says "keep the hidden write as is", but C07 says "write hidden and sub text only when changed". Restore the reviewer's limit. The reviewer's (c) reflow-cache risk, "invalidate on resize and orientationchange", was dropped from C07 and must come back.
- **C08 ship.**
- **C09 ship.**
- **C10 ship.**
- **C11 amend.**
  - Add two viewports to the check: 744x1133 (iPad mini) and 1024x1366. Both sit near the `max-width: 744px` padding rule.
  - The duplicated size formula now has two sources of truth, so the proposed test must tie the `--dock` calc to the `.toggle button` min-height (app.css:102, 111).
  - The C11 edit moves `--ts` (app.css:95). `tests/lib.test.mjs:3066` pins the text of the rule at line 108. Re-run it.
- **C12 ship.**
- **C13 ship, optional.**
- **C14 ship.**
- **C15 ship.**
- **C16 ship.**
- **C17 ship.**
- **C18 amend.**
  - Add `shortcuts/dev/test_kidsmedia.py:466`: a Python oracle written "from docs/web-ui.md and web/lib.js". It does not import lib.js, so nothing breaks, but the comment goes stale.
  - Two historical harness scripts call `lib.stripFit(kinds, ...)`: `claudedocs/research/2026-12-09-notch-spacing/spacing.mjs:28-32` and `2026-12-09-play-size/spacing.mjs:35-38`. They also call `notchMode`, `notchArc` and `notchGeometry`. C26 breaks them (see (c)).
- **C19 amend.**
  - Docs line 1187 and the SEARCH_GLYPH nudge workflow break. docs/web-ui.md:1487 says "the next nudge is one number: `SEARCH_GLYPH.smidge` in `lib.js`".
  - Moving the constant to `tests/css-pins.mjs` makes that workflow a two-file edit. Update docs lines 845-850, 1007, 1027, 1251 and 1467.
- **C20 amend.** The same stale docs lines apply (1027 names `NOTCH_EXTRA`; docs/web-ui.md:1251). Both are named in (c).
- **C21 amend.** C22 edits line 301 and C21 edits line 302 (`.badge`). Adjacent hunks collide if they land as parallel branches.
- **C22 amend.**
  - `--grad` (app.css:11) is also claimed by C21 through O03. Assign it to one item.
  - C22 (line 34) and C46 (lines 34-35, 598-600) both edit the z-index tokens. C46's test list omits `tests/lib.test.mjs:915`, which C22 lists. Both are missing from (d).
- **C23 amend.** C22 and C23 both edit app.css line 10: `--coral` goes, `--ring` is renamed. Order them or merge them. The change is a visible UI change (a new white outline), not a pure cleanup. Say so in the commit.
- **C24 ship.**
- **C25 ship.**
- **C26 amend.**
  - Add the two `claudedocs` harness scripts named in (c). Either update them in the same commit or mark them historical.
  - Also add `docs/web-ui.md:86-87, 96` and `docs/web-ui.md:819`.
- **C27 ship.** Check passed: `deploy.sh` rsyncs with `--delete` and no file list names `voices.html`, so the page vanishes from the Pi on the next deploy.
- **C28 ship.**
- **C29 ship.**
- **C30 amend.** Keep the `#/play/<path>?x-success=...` branch of `route()` untouched. `shortcuts/dev/test_kidsmedia.py:11` and docs/web-ui.md:507-537 depend on it. Add a one-line check that the Shortcut's play link still routes.
- **C31 ship.**
- **C32 ship.**
- **C33 ship.**
- **C34 ship.**
- **C35 ship.**
- **C36 ship.**
- **C37 ship.**
- **C38 ship.**
- **C39 ship.**
- **C40 reject as one id (wrongly merged).** The id bundles about nine unrelated edits in three files. Re-split it into one id per edit. Its line ranges collide with C18, C33 and C19 (see (d)). Its own condition, "do only while a stage already touches those lines", cannot be scheduled.
  - It also cites reuse#18, which the unverified list treats as unchecked (the fetch-decode half), while C40's evidence never checks it.
- **C41 ship.**
- **C42 ship.**
- **C43 reject as one id (wrongly merged).** Three different edits share one id:
  - the hero `decoding`/`fetchpriority` hint, a performance change;
  - removing the `startSfx` try/catch, a cleanup;
  - removing `video.disablePictureInPicture` (app.js:422), which needs a device check.

  Split the id. Only the hero hint belongs in goal G1.
- **C44 ship.**
- **C45 ship.** It needs the order after C00. Check that `docs/web-ui.md` can take the history comments.
- **C46 amend.** `altitude#11` is cited, but altitude#11 is the ICONS finding that C31 also cites. Remove it from C46 and re-count reviewers. C46 overlaps C22 (line 34 z-index tokens) and edits the same test lines as C15.

**Own finds.**
- **O01 ship.** Needs an iPad check.
- **O02 ship, already folded into C06.**
- **O03 ship.**
- **O04 ship.**
- **O05 ship.**

## (b) Contests of rejections and "unverified"

1. **altitude#18 is in two buckets.** It sits in both the rejected group and the unverified list, and no reason is given for either. I checked its one factual claim and it holds. `secure.html:26` says "--z-back line 33", but `--z-back` is declared on `app.css:34`. Every CSS edit that shifts lines also stales the other line citations in that comment: "line 15-16, 19, 20, 27". Move this to confirmed, cost low: replace the line citations with token names.
2. **reuse#21 is in no bucket.** Back button and player Close X are the same glass rule written twice, with a third copy in `secure.html`. Two drift tests exist only to hold the copies equal (stage1-reuse.json:247-253). The verdict names reuse#21 only in ordering conflict 5, so it has no C id and cannot be scheduled. Confirm it as a medium-cost item, or reject it with a reason.
3. **responsiveness#3's other sub-edits have no id.** Its text covers the `applySort` direction flip (reverse with one `append`), `content-visibility`, and the 40-55 ms stalls after back, recents tile and recents Play.
   - C07 takes the toggle half only. `content-visibility` is unverified, correctly.
   - The measured back-tap stall (51.5 ms, worst 69) and recents stalls have no confirmed fix and no rejection. That is the main G1 evidence.
   - Experiment results give applySort at 3-6 ms for a sort flip, which cannot explain the 49 ms rAF gap, and the verdict never reconciles the two. Add an item or state the reason in the verdict.
4. **responsiveness#4 (wand freeze, about 120 ms) is unverified for a reason that does not need an iPad.** The one-frame deferral is a small edit. Verify it in WebKit and keep only the `getUserMedia` gesture check for the device.
5. **bare-html-css#10 versus C08.** The verdict rejects an SVG sprite for icons but confirms "a cloned pre-parsed SVG" in C08. These are different edits, so the split is defensible. State the distinction in the rejection text.
6. **efficiency#9 and the :has() rejection** are fine: the reviewer's own condition was evidence first.

## (c) My own findings

Outside-scope dependents first. The label "gap in scope" applies to all of them.

1. **tests/lib.test.mjs reads claudedocs evidence files.** About 25 tests do (lines 1382, 1478, 2680, 2697, 2752, 2795 ... 4035). Any claudedocs tidy-up or rename fails the suite. C00's "delete the copy" must name the single file. *(gap in scope)*
2. **docs/web-ui.md goes stale for at least 20 items:**
   - 86-96 (stripFit, onePerTitle, stripPlacement);
   - 621, 786 (`playsInline(ua)`), 819 (`tileWidth`);
   - 845-850 (`TAB_OVERLAP`, `tabPad`);
   - 1007 (`pullOffset`);
   - 1027 (`NOTCH_EXTRA`);
   - 1043, 1046, 1048, 1049 (touchmove, palm, dragstart, selectstart, mash);
   - 912-920 (`--spd`);
   - 1187 (the "calc equals `tabPad`" test);
   - 1251 (`LATEST_*`);
   - 1467, 1487 (`SEARCH_GLYPH`);
   - 366 and 44 (voices.html, `--dock`).

   No test reads the docs, so nothing fails. The verdict names docs only for C27 and C34. *(gap in scope)*
3. **Two `claudedocs` scripts call `lib.stripFit(kinds, h, width, gap)`.** They are `2026-12-09-notch-spacing/spacing.mjs:28-32` and `2026-12-09-play-size/spacing.mjs:35-38`. C26 changes the signature and they break. They also call `notchMode`, `notchArc` and `notchGeometry`. *(gap in scope)*
4. **secure.html:24-26 cites app.css by line number.** Examples: "line 15-16", "--sb line 19", "--z-back line 33". C11, C22, C23 and C46 all shift those lines. *(gap in scope)*
5. **shortcuts/ depends on the `#/play/<path>?x-success|x-cancel|x-error` contract.** See `shortcuts/dev/test_kidsmedia.py:11`, docs/web-ui.md:507-537 and `tests/lib.test.mjs:317-352`. C30 and C18 must leave `parsePlayLink` and `route()`'s play branch untouched. *(gap in scope)*
6. **nginx and the dev server need no edit.** `location /` is `no-cache`, `/audio/` is 86400 s, `/vendor/magic/` is immutable. `tools/dev-server.py:171` special-cases only `library.json` and `index.html`. `tests/lib.test.mjs:2274-2293` pins only the ca, secure and shortcut locations. Neither site file names an app file. `verify/` and `deploy.sh` name no web file; `deploy.sh` rsyncs the whole tree with `--delete`. No service worker exists. `web/index.html:75`'s heal list (`app.js, lib.js, sfx.js, app.css`) loses nothing in any C item. *(this is a checked clean result)*
7. **dedup, confirmed accurate.** I traced every raw stage1 id (altitude 19, bare 12, efficiency 11, reuse 26, simplification 19, responsiveness 7) to a bucket. Gaps: reuse#21 (no bucket) and altitude#18 (two buckets). blank-01 to blank-04 were checked only through the verdict's citations; each id #1 to the last appears at least once. *(wrongly merged: C40, C43 as above)*

## (d) Missing or wrong ordering conflicts

The verdict's 10 conflicts miss these:
1. **C18, C33 and C40 on lib.js.** C40 edits lib.js 122-135, 905-927, 915-956 and 1511-1526. C18 deletes metaLine (122), SORT_KEYS (127) and nextSort (132), and `togglePopWanted` (1521-1527). C33 moves doc blocks at 934-935. They share tests 2041-2051. Do C40's pieces as part of C18/C33, or drop C40.
2. **C22 and C46 on app.css:34-35 and 598-600** and `tests/lib.test.mjs:915`.
3. **C22, C23 and C21/O03 on app.css:10-11.** `--coral`, `--ring` and `--grad` sit on two lines.
4. **C21 and C22 on app.css:301-302.** Adjacent lines.
5. **C11 and C22 on the `.toggle` rules (app.css:95-111) and test 3066.** C11 moves `--ts`; C22 drops `background: #fff` at 108.
6. **C17 and C19/C20 on lib.js 980-1000.** Adjacent lines: `STRIP_PAD` (980-982), `NOTCH_EXTRA` (990), `LATEST_*` (993-1000).
7. **C02 and C01 on `initGuard`.** Conflict 2 already treats C02+C12+C01 as one unit, but C01 and C02 both change the same click handler's early returns. Do them in one review pass.
8. **Conflict 3 is incomplete:** C26 changes `stripFit`, so the historical scripts in (c)3 need a decision before C26 lands.

## Closing judgment

The merge step is mostly sound: every raw stage1 finding maps to a bucket except reuse#21, and altitude#18 sits in two. Two merges, C40 and C43, are catch-all ids that hide unrelated edits and device-check items. The widest gap is outside web/: about 20 stale lines in docs/web-ui.md, two historical harness scripts that call `stripFit`, secure.html's line-number citations into app.css, and 25 tests that read claudedocs files. The verdict also leaves no confirmed fix for the biggest measured stalls (back and recents taps, 50-69 ms). I would ship the "ship" items above, but amend C02, C04, C06 and C07 and split C40 and C43 first.

Key paths:
- `/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-10-simplify-redteam/stage2-verdict.json`
- `/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-10-simplify-redteam/stage1-reuse.json:247`
- `/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-10-simplify-redteam/stage1-responsiveness.json:43`
- `/Volumes/Local Files/Projects/kidsmedia/web/app.js:1618-1643`
- `/Volumes/Local Files/Projects/kidsmedia/web/secure.html:24-26`
- `/Volumes/Local Files/Projects/kidsmedia/tests/lib.test.mjs:1382`
- `/Volumes/Local Files/Projects/kidsmedia/docs/web-ui.md:1043-1049`
- `/Volumes/Local Files/Projects/kidsmedia/rootfs/etc/nginx/sites-available/kidsmedia:86-88`
- `/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-09-notch-spacing/spacing.mjs:28-32`
- `/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/2026-12-09-play-size/spacing.mjs:35-38`