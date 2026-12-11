#!/usr/bin/env python3
"""@pocTriage: (simplify-redteam, stage 1, responsiveness) assembles stage1-responsiveness.json from the results-*.json files of responsiveness.mjs. The measurements are copied from the results; the verdicts and edits are authored here.
Usage: python3 -I assemble-stage1-responsiveness.py <evidence dir>"""
import glob
import json
import sys

D = sys.argv[1]
rows = []
for f in sorted(glob.glob(D + '/results-*.json')):
    r = json.load(open(f))
    if r.get('exp') not in (None, 'controls') or 'measurements' not in r or not r.get('complete'):
        continue
    for m in r['measurements']:
        if m.get('median_ms') is None and not m['metric'].startswith('swallowed'):
            continue
        row = {'control': m['control'], 'metric': m['metric'], 'median_ms': m['median_ms'], 'worst_ms': m['worst_ms'], 'runs': m['runs'], 'viewport': r['viewport'], 'variant': r['variant']}
        if m['metric'].startswith('swallowed'):
            row['swallowed'] = m.get('swallowed'); row['errors'] = m.get('errors')
        rows.append(row)
seq = json.load(open(D + '/results-seq-base-ipad.json'))['seq']
wc = json.load(open(D + '/results-wobblecost-base-ipad.json'))['wobblecost']
idle_base = json.load(open(D + '/results-idle2-base-ipad.json'))['idle']
idle_wob = json.load(open(D + '/results-idle2-wobble-ipad.json'))['idle']
layers = {k: {'total': v['total'], 'shown': v['shown'], 'shownAreaPx': v['shownAreaPx'], 'items': v['items']} for k, v in json.load(open(D + '/results-layers-base-ipad.json'))['layers'].items()}

findings = [
 {'file': 'web/app.js', 'line': '1634-1643', 'summary': 'The mashing lock drops the second tap on ANY button, link or card that lands within 350 ms of an accepted one, silently: a toggle, a sort label then its row, the direction triangle twice, a heart twice all lose the second tap (the child-proofing guard was meant for navigations).',
  'cost': 'low', 'edit': "Keep the multi-finger test for every target and apply the lock only to navigations. In the click handler at app.js:1636-1642, after `if (!tapAllowed(ts)) {...}`, change `if (!mashDue(lastNav, now)) {...} lastNav = now;` so it runs only when `t.matches('a[href], .card, .ep, .round.back')`; a non-navigation button neither waits for the lock nor sets it.",
  'tests': ['tests/lib.test.mjs:1807 (regex on mashDue(lastNav, now), tapAllowed(ts): still true)', 'tests/lib.test.mjs:1775-1776 (MASH_MS and mashDue: unchanged)'],
  'behaviour_risk': 'A child can now repeat a toggle (sort label, tabs, hearts) faster than 350 ms; each is idempotent per tap and nothing navigates. Navigation taps keep the 350 ms lock.', 'confidence': 'high'},
 {'file': 'web/app.css', 'line': '739, 754-780', 'summary': '--spd: 2 (the owner\'s half-speed ruling of 2026-12-09) doubles the time to the VISIBLE effect of every tap: sort menu 50 % at 310 ms and 95 % at 526 ms (276 at speed 1), search bar 95 % at 558 ms (286), page title after a poster or recents tap 50 % at 310 ms (160) and 95 % at 380 ms (200); the press look itself is not slowed (first visible change 32 ms at both speeds).',
  'cost': 'low', 'edit': 'Owner decision, a swag: keep --spd: 2 for pops, entrances and release springs, and give the durations that sit on the path of a tap\'s effect a second token, `--spd-fast: 1`: --dur-menu, --dur-fade, --dur-search, --dur-search-close, --dur-page (app.css:765-770) become `calc(Nms * var(--spd-fast))`. Declare --spd-fast beside --spd at app.css:739 and reset it to 1 in the reduced-motion block (app.css:981).',
  'tests': ['tests/lib.test.mjs:1434 (every duration token must match calc(Nms * var(--spd)): allow --spd-fast)', 'tests/lib.test.mjs:1425-1426, 1441 (speed token and reduced-motion rule)'],
  'behaviour_risk': 'Menus, the search bar and page rises run at normal speed while the rest stays slow: the owner asked for slow, playful motion, so this is theirs to approve; JS timers that mirror those durations (app.js spd(), wait()) must use the same token.', 'confidence': 'high (numbers) / medium (whether to change it)'},
 {'file': 'web/app.js', 'line': '248-292, 265-275', 'summary': 'Taps that re-render the grid or swap the page leave the main thread busy for 40-55 ms on this Mac (rAF gap in the second around the tap: sort direction 49 / worst 59, tab toggle 39.5 / 55, back 51.5 / 69, recents tile 50 / 55, recents Play 39 / 55, iPhone poster tile 33.5 / 55); taps with no re-render stay at the 17 ms frame (19-28). An iPad is likely 2-3x slower.',
  'cost': 'medium', 'edit': 'Guess, to confirm with a Web Inspector timeline on the iPad: applySort() re-writes `sub.textContent`/`hidden` on all 129 cards and `setChildren` re-orders the whole grid on every flip, and enterCards() clears the class on all cards and forces a layout (`void document.body.offsetWidth`, app.js:270). Smallest edits: in applyScope/applySort only touch cards whose text or position changed; on a direction flip reverse with one `grid.append(...[...grid.children].reverse())`; add `.card { content-visibility: auto; contain-intrinsic-size: auto 300px; }` (Safari 18.0 or newer, named) so off-screen cards skip layout.',
  'tests': ['tests/lib.test.mjs (the applySort / enterCards source tests: grep "enterCards" and "applySort")'], 'behaviour_risk': 'content-visibility can change the scroll-driven row-tilt and Find; test on the iPad.', 'confidence': 'medium'},
 {'file': 'web/app.js', 'line': '596-600, 736-745', 'summary': 'The wand tap blocks the main thread for about 120 ms (rAF gap 121 / worst 148 ms, 10 ms-timer lateness 115 / worst 138 ms, 10 runs, camera stubbed); the pressed state itself is set in 10 ms, so the freeze comes right after the tap lands.',
  'cost': 'medium', 'edit': 'Guess: let the wand paint its "starting" state and play the pop first, then begin the runtime load and camera request one frame later (`requestAnimationFrame(() => setTimeout(start, 0))` around start() at app.js:743), so the 120 ms is not in the tap\'s own frame.', 'tests': ['tests/lib.test.mjs (magic wiring tests: grep "kmMagic" and "wand")'],
  'behaviour_risk': 'The camera permission prompt must still come from the tap\'s gesture: confirm getUserMedia is still allowed one task later on iOS before changing.', 'confidence': 'medium'},
 {'file': 'web/app.js', 'line': '1296-1312', 'summary': 'The tilt wobble costs 4-5 ms of style and layout per write on this Mac (645 elements under #grid, with or without html[data-wobble]; 300 writes: median 5 ms, p95 5-7 ms) and a simulated 60 Hz sensor keeps the main thread about 15 % busy at idle (timer samples 466 vs 545) with no dropped frame; on a poster tap the rAF gap went from 19 ms (worst 28) to 42 ms (worst 53). Wobble is off by default, so it matters only on a device where it was switched on.',
  'cost': 'low', 'edit': 'In tiltFrame (app.js:1305-1312) skip the two setProperty calls when the rounded strings equal the last written ones, write at most every second frame (30 Hz), and clear/stop while `document.body.dataset.view !== "home"` (the grid is hidden on detail pages: add `view` to wobbleCtx at app.js:1280 and to tiltAllowed in lib.js:1571).',
  'tests': ['tests/lib.test.mjs:2170-2185 (one requestAnimationFrame in the block; loop stops when not allowed)', 'tests/lib.test.mjs tiltAllowed cases near :2113-2160 if a view flag is added'], 'behaviour_risk': 'A lean at 30 Hz is still smooth with TILT_SMOOTH 0.2; the lean must still return to 0 when not allowed.', 'confidence': 'medium'},
 {'file': 'web/app.css', 'line': '800-803', 'summary': 'The heart has no pressed look: with a 100 ms held press nothing visible changes before the release, so its only feedback starts at the click (DOM state 10 ms after the event, the spring pop after that). Every other control shows a change by 16-32 ms.',
  'cost': 'low', 'edit': 'Add `.heart` and `.heart:active` to the press group, as a new rule AFTER the motion kit (the kit is held byte for byte): `.heart:active { transform: scale(.88); transition: transform var(--dur-press) var(--ease-press); }`.', 'tests': ['tests/lib.test.mjs:1476 (the kit is motion.css byte for byte: add the rule after it, not inside)'], 'behaviour_risk': 'The heart\'s own .pop-on / .pop-off animation also sets transform: check the :active scale is overridden cleanly when the pop plays.', 'confidence': 'medium'},
 {'file': 'web/app.css', 'line': '123-129, 877', 'summary': 'Search opens a full-screen backdrop blur (the .sscrim is 967,600 px2 at 1180x820, blur 0 to 14 px over 520 ms at speed 2): the largest live-blur layer in the app and the only one that is full screen. Its GPU cost cannot be measured in Playwright WebKit; the other glass layers are small (home 1 layer of 47,000 px2; sort menu 2; show page 2; player 4, the largest 83,000 px2).',
  'cost': 'low', 'edit': 'Only if the iPad shows a stutter on search open: do not animate the blur radius (set blur(14px) at the start and fade only the tint colour), or drop the blur and keep the 0.6 dim.', 'tests': ['tests/lib.test.mjs (grep "sscrim")'], 'behaviour_risk': 'The notes at app.css:877 say the layer is never opacity-animated (iOS drops the blur): keep that.', 'confidence': 'low'},
]

ranked = [
 {'rank': 1, 'cause': 'Mashing lock swallows quick second taps on every button (hypothesis 3, in part)', 'numbers': 'second tap swallowed 4/4 at gaps of 100 and 250 ms for both pairs tried (sort label then row; TV Shows then Movies), 4/4 at 340 ms for label-then-row, 0/4 at 340 ms for tab-then-tab and 0/4 at 400 and 600 ms; gaps include about 20-40 ms of harness overhead. No other tap in 14 controls x 10 runs was lost (swallowed 0 everywhere).', 'smallest_fix': 'app.js:1636-1642: lock only a[href], .card, .ep, .round.back (finding 1)'},
 {'rank': 2, 'cause': 'Half-speed motion (--spd: 2) doubles the time until the effect of a tap is visible (hypothesis 1: IN for completion, OUT for press feedback)', 'numbers': 'sort menu 50 % / 95 %: 310 / 526 ms (speed 1: 163 / 276); search bar 142 / 558 ms (84 / 286); iPhone search 294 / 650 ms; page title after a poster tap 310 / 379 ms (160 / 200). Press look: first visible change 32 ms at both speeds, 50 % of the squash at about 50 ms at both.', 'smallest_fix': 'app.css:739 and 765-770: a --spd-fast: 1 token for menu, fade, search, page durations (finding 2), the owner decides'},
 {'rank': 3, 'cause': 'Main-thread blocks after taps that re-render the grid or the page (hypothesis 8)', 'numbers': 'rAF gap 39-55 ms median / 55-69 worst on sort flip, tab toggle, back, recents tile and Play; 19-28 ms (a normal 17 ms frame) on taps that re-render nothing. 129 cards re-ordered per flip. No long-task API in this WebKit: measured by rAF gaps and a 10 ms timer.', 'smallest_fix': 'app.js:248-292 touch only changed cards, reverse on a flip; content-visibility on .card (finding 3)'},
 {'rank': 4, 'cause': 'Wand tap freezes the page for about 120 ms', 'numbers': 'rAF gap 121 / worst 148 ms; timer lateness 115 / worst 138 ms; state change 10 ms.', 'smallest_fix': 'app.js:743: start the runtime one frame after the pop (finding 4)'},
 {'rank': 5, 'cause': 'Tilt wobble writes custom properties on #grid at sensor rate (hypothesis 4: weak, only when switched on)', 'numbers': 'write plus flush 5 ms median (4-7 ms) for 645 elements; idle at 60 Hz: frame median 17 ms, p95 18, max 19 (same as off), timer samples 466 vs 545 (about 15 % busier); poster-tap rAF gap 19 to 42 ms.', 'smallest_fix': 'app.js:1305-1312: skip unchanged writes, 30 Hz, stop off the home view (finding 5)'},
 {'rank': 6, 'cause': 'The heart shows nothing while it is pressed', 'numbers': 'no visible change in a 100 ms hold (pressVisible null in 6 of 6 held runs: 3 iPad, 3 iPhone); DOM change 10 ms after the event.', 'smallest_fix': '.heart:active rule after the kit (finding 6)'},
]

hyp = [
 {'id': 1, 'name': '2x animation slowdown', 'verdict': 'IN for how long the effect takes to appear (about 1.9x), OUT for press feedback', 'numbers': 'see rank 2; first visible change of a held press 32 ms at --spd 2 and 32 ms at --spd 1 (sort button, search, poster tile)'},
 {'id': 2, 'name': 'long-press logic (450 ms)', 'verdict': 'OUT', 'numbers': 'recents tile: press visible 15.5 ms, menu DOM state 483 ms (450 ms hold plus one frame and the rAF in openTileMenu), plain tap of the same tile: navigation state 15 ms, 0 of 10 swallowed; the tile menu rows use the same click path'},
 {'id': 3, 'name': 'child-proofing touch layer', 'verdict': 'IN only for the mashing lock (rank 1); OUT for palm touchstart preventDefault, pinch, contextmenu, selectstart, dragstart', 'numbers': 'defaultPrevented click: 0 in every run; swallowed 0/10 on every control except the lock cases; the palm check needs a contact radius above 46 px, which Playwright touches never reach (a real finger needs the iPad)'},
 {'id': 4, 'name': 'tilt wobble at sensor rate', 'verdict': 'weak (rank 5); off by default', 'numbers': 'see rank 5'},
 {'id': 5, 'name': 'sfx() on every tap', 'verdict': 'OUT', 'numbers': 'event to AudioBufferSource.start 0-4 ms median (worst 11); all pointerdown listeners together 0-1 ms median (worst 3), all click listeners 0 ms to 11.5 ms (the tab toggle, which re-renders the grid inside the click: worst 15); context state is the Mac\'s, resume cost on a real iPad is unmeasured'},
 {'id': 6, 'name': 'pull-to-refresh and document-level touch listeners', 'verdict': 'OUT for taps; scrolling unmeasured', 'numbers': 'total handler time on pointerdown 0-1 ms median (worst 3); the non-passive document touchstart (app.js:1633) and touchmove (app.js:1622) listeners delay scroll starts, which a tap test cannot show'},
 {'id': 7, 'name': 'burst() timers and class churn', 'verdict': 'OUT', 'numbers': 'burst() (defined at app.js:60) has 8 call sites (app.js:402, 673, 674, 697, 743, 769, 1052, 1135), none on the tap path of the measured controls except the long-press and the wand'},
 {'id': 8, 'name': 'long tasks', 'verdict': 'IN, moderate (rank 3 and 4)', 'numbers': 'the WebKit used lists no longtask entry type; rAF gaps and timer lateness used instead; worst gap in any control 148 ms (wand), 75 ms (iPhone Play triangle), 69 ms (back)'},
 {'id': 9, 'name': 'backdrop-filter and blur layers', 'verdict': 'OUT as a standing cost; the full-screen search scrim is unproven', 'numbers': json.dumps({k: {'layers': v['shown'], 'px2': v['shownAreaPx']} for k, v in layers.items()})},
]

out = {
 'reviewer_id': 'responsiveness', 'head': '15864aa', 'build': '5.54.2',
 'method': {'engine': 'Playwright WebKit 27.2 (webkit-2388) on a Mac, touch emulation (hasTouch, isMobile), quiet(context) on every context', 'viewports': 'iPad landscape 1180x820 at 2x, iPhone portrait 390x844 at 3x', 'server': 'git archive of HEAD web/ served by tools/dev-server.py on 127.0.0.1:8297 (own state service on 8284); no repo file was edited, variants are context.route() text edits',
            'taps': 'touchscreen.tap (touch events, 5 ms contact) for effect timing; a held pointer (100 ms) for the pressed look; a held pointer (800 ms) for the long-press', 'probe': 'in-page capture listeners on window (event.timeStamp = t0), an always-on rAF loop sampling the watched element\'s computed style and the effect function each frame (frame quantum 16.7 ms), a 10 ms timer for main-thread lateness',
            'runs': 'tap controls 10 runs, held press 5 (iPad) or 3 (iPhone, wobble), up to 3-5 WebKit processes ran at once on an otherwise idle Mac, so worst values carry some contention; the idle frame test ran alone'},
 'findings': findings, 'ranked_causes': ranked, 'hypotheses': hyp, 'measurements': rows,
 'experiments': {'mash_lock_second_tap': seq, 'wobble_style_cost_ms_per_write': wc, 'idle_6s_base': idle_base, 'idle_6s_wobble_60hz': idle_wob, 'backdrop_layers_ipad': layers},
 'clean_notes': [
  'web/sfx.js: reviewed and measured, no finding: sound starts 0-4 ms after the event and the preloaded buffers never wait on a fetch in the measured flow.',
  'Every control answers in the DOM within 21 ms median (13 controls on the iPad, 10 on the iPhone); pointerdown to click is 1-3 ms median (worst 9); no click was default-prevented.',
  'The sort row is pressed at once: a direct probe read matrix(0.96) 40 ms after the pointerdown (the harness row-press number of 116 ms is a stale-element artefact and is not used).',
  'The 450 ms long-press adds no delay of its own: menu state at 483 ms, press look at 16 ms.',
 ],
 'guesses': ['Finding 3 names applySort/enterCards from reading, not from a profile; the 40-55 ms is measured, the attribution is a guess.', 'Finding 4 attributes the wand block to start(); only the gap is measured.', 'The iPad being 2-3x slower than this Mac is an assumption.', 'Finding 2 is an owner decision: the numbers are measured, the change is a proposal.'],
 'only_a_real_ipad_can_prove': ['Actual finger contact: contact duration, touch radius (the palm guard at 46 px), and whether :active shows for a quick tap.', 'The absolute main-thread cost on an A or M iPad (all blocks here are a Mac\'s), and the 120 Hz frame budget.', 'Scroll start latency with the non-passive document touchstart/touchmove listeners (app.js:1622, 1633) and pull-to-refresh.', 'The GPU cost of the full-screen search blur, the glass pills and the player bar; thermal throttling.', 'AudioContext resume and output latency (Playwright runs the Mac\'s audio, muted), the real deviceorientation rate (60 Hz is an assumption) and the motion permission flow.', 'The Fullscreen button: it is hidden in this WebKit (no element fullscreen route), so it was not measured.', 'The camera and the wasm start of the wand with a real camera.'],
 'complete': True, 'stage': 1, 'count': len(findings),
}
json.dump(out, open(D + '/stage1-responsiveness.json', 'w'), indent=1)
print('wrote', len(rows), 'measurements', len(findings), 'findings')
