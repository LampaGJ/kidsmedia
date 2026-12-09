# KidsMedia motion spec, v5.1 Phase A (#32)

Owner, 2026-12-08: "lets also PLAY UP all the animations by making them more dramatic/slower/more bouncy/fun/excited".
Scope: a spec and a proof page. Phase A wrote it with no edit to `web/`. **Phase B (#32, v5.1) wired it in with two owner changes of 2026-12-09 ("dont spin the magnifying glass. slow all animations 0.5x"): the magnifier never spins or ticks, and every duration is doubled once, in the tokens (`--spd: 2`). Where a row below still says "spin" for the magnifier, or quotes a time, read it as changed: the record is section 7.** The times in the 36-row table are the Phase A values at `--spd: 1`; the app runs them twice as long.
Line numbers below are `web/app.css` and `web/app.js` as read on 2026-12-08 on `feat/web-ui-and-library`; another agent is editing them, so they may have moved. Selectors are the stable key.

Files in this folder:

| File | What it is |
|---|---|
| `motion.css` | The tokens, keyframes and rules, with the app's own selectors. Paste it after the last rule of `web/app.css`. |
| `demo.html` | The proof page: 39 rows, a replay button each, a speed slider (default 0.5x, the shipped speed, `--spd: 2`), a reduced-motion preview. It inlines `motion.css`, so it runs the CSS that ships. |
| `gen-springs.py`, `build-demo.py`, `demo.template.html` | Generators. `python3 -I gen-springs.py` prints the spring tokens; `python3 -I build-demo.py` rebuilds `demo.html`. |

## 1. The rules this spec follows

1. Only `transform` and `opacity` move. Exceptions already in the app, kept and named: `width` on `.sbar` (fixed, nothing reflows), the `--ring` angle on the hold ring, the `--c` colour tween on `body`. One new exception: `clip-path` on `.mbar::before` (clip-path is already used on the notch).
2. A response to a tap settles inside 700 ms (token `--dur-*` plus any stagger; the spring tail under 2% amplitude is not counted). Rows that need a stagger cap the stagger so the sum stays at or under 700 ms.
3. Slower means 1.3x to 2x the current duration. Where a row is longer than 2x, the old motion was a plain tween with no bounce; the extra time is the spring tail, and the first peak still arrives in about a third of the new time. Those rows say so.
4. Press goes down fast and comes up slow. The browser uses the transition of the state it goes TO, so the base rule carries the spring (release) and the `:active` rule carries the quick ease (press).
5. Every distance, scale and angle is multiplied by `--mv`. Reduced motion sets `--mv: 0`, so each entrance becomes a fade and each squash becomes nothing, with no second set of rules.
6. Every duration is multiplied by `--spd`. The demo slider sets it; `--spd: 2` is the shipped default (half speed, owner 2026-12-09): the one place speed is set, and JS timers read it too (`app.js` `spd()`). The hold is the one exception: `--hold: 450ms` equals `LONGPRESS_MS` (`web/lib.js:740`), which is behaviour, not decoration.
7. No `will-change` in any stylesheet. No `fill-mode: forwards` or `both` except `row-tilt`. No z-index literal (a test in `tests/lib.test.mjs` forbids one; `motion.css` uses `var(--z-under)`).

## 2. Tokens (paste into `:root`; the same block is at the top of `motion.css`)

Springs are damped-spring step responses (`gen-springs.py`), written as `linear()` with a `cubic-bezier` fallback for iOS before 17.2. The fallback's peak matches the spring's overshoot. The simulator run (iOS 26.5) reported `CSS.supports("transition-timing-function","linear(0,1)")` true on both devices.

| Token | Overshoot | Fallback | Used for |
|---|---|---|---|
| `--ease-spring-tiny` | 1.5% | `cubic-bezier(.34, 1.22, .64, 1)` | search bar width (a screen edge is 4 px away) |
| `--ease-spring-soft` | 7.8% | `cubic-bezier(.34, 1.49, .64, 1)` | pages, hero, result rows, player stage |
| `--ease-spring` | 17.9% | `cubic-bezier(.34, 1.81, .64, 1)` | pops, menus, tiles, items |
| `--ease-spring-big` | 33.3% | `cubic-bezier(.34, 2.22, .64, 1)` | heart, press release, jelly |
| `--ease-out` | none | | fades, entrances with no bounce |
| `--ease-press` | none | | a finger going down |
| `--ease-in-back` | pulls back first | | exits |
| `--ease-inout` | none | | search close, the hold |

Existing curve for comparison: `cubic-bezier(.34, 1.56, .64, 1)` (app.css:211, 330, 336, 434), about 12% overshoot. The new `--ease-spring` is `cubic-bezier(.34, 1.81, .64, 1)` as fallback and a real spring as the primary.

```css
:root {
  --spd: 2;  --mv: 1;     /* Phase B: 2 = half speed (Phase A: 1) */
  --ease-out: cubic-bezier(.16, 1, .3, 1);
  --ease-press: cubic-bezier(.22, 1, .36, 1);
  --ease-in-back: cubic-bezier(.36, 0, .66, -.56);
  --ease-inout: cubic-bezier(.65, 0, .35, 1);
  --hold: 450ms;                                   /* = LONGPRESS_MS; not scaled */
  --dur-press: calc(180ms * var(--spd));   --dur-release: calc(380ms * var(--spd));
  --dur-fast: calc(220ms * var(--spd));    --dur-fade: calc(260ms * var(--spd));
  --dur-fade-slow: calc(520ms * var(--spd));  --dur-pop: calc(480ms * var(--spd));
  --dur-jelly: calc(560ms * var(--spd));   --dur-heart: calc(640ms * var(--spd));
  --dur-menu: calc(520ms * var(--spd));    --dur-menu-out: calc(240ms * var(--spd));
  --dur-search: calc(640ms * var(--spd));  --dur-search-close: calc(580ms * var(--spd));
  --dur-flip: calc(560ms * var(--spd));    --dur-page: calc(640ms * var(--spd));
  --dur-card: calc(420ms * var(--spd));    --dur-tile: calc(370ms * var(--spd));
  --dur-shake: calc(640ms * var(--spd));   --dur-glow: calc(900ms * var(--spd));
  --dur-bar: calc(700ms * var(--spd));
  --stagger: calc(60ms * var(--spd));  --stagger-card: calc(25ms * var(--spd));  --stagger-tile: calc(28ms * var(--spd));
  --sdur: var(--dur-search);                       /* the name the test harness already overrides (app.css:20) */
}
/* the four springs: the cubic-bezier fallbacks above, then the linear() versions inside @supports: see `motion.css` lines 48-55 */
```

Duration budget check (stagger plus duration, all at `--spd: 1`; the app runs them at 2, so double each): home posters 11 x 25 + 420 = 695 ms; episode tiles 160 + 6 x 28 + 370 = 698 ms; long-press menu 60 + 2 x 60 + 480 = 660 ms; detail page hero 640 ms, last text block 210 + 480 = 690 ms, heart 330 + 480 = 810 ms (a decoration after the page has landed; the page is usable from 640 ms).

## 3. Inventory: what the code animates today (34 entries)

Page transitions: none. `route()` flips `hidden` on `#home`, `#movie`, `#show` (`web/app.js:791, 810`) and the player does `box.hidden = false`; `scrollTo` is instant. The only page-level motion is the hero `pop`. There is no coverflow in the code: the only horizontal scroller is `.row` (Favorites) with `scroll-snap-type: x mandatory` (app.css:160); the grid and the pages scroll natively.

| # | Selector | Today (duration, easing) | Compositor? |
|---|---|---|---|
| I01 | `body` `--c` | `transition: --c .6s ease` (:39); repaints the full-screen glow `body::before` | no (paint) |
| I02 | `.toggle button` | `transform .15s`; `:active` scale .94 (:76, :81) | yes |
| I03 | `.round` | `transform .15s`; `:active` .94 (:85, :81) | yes |
| I04 | `.sscrim` | `opacity .25s` (:88) | yes |
| I05 | `.sbar` | `width var(--sdur, 450ms) cubic-bezier(.34, 1.2, .64, 1)` (:95) | no (layout; fixed, measured 0 px moved) |
| I06 | `.s-go` | `transform .12s`; `:active` .92 only while closed (:99, :101) | yes |
| I07 | `.s-x` | `transform .12s`, `:active` .92 (:109, :112); the transition is replaced by I08's shorthand, so it never runs | yes (dead) |
| I08 | `.sbar > input`, `.sbar > .s-x` | `opacity .2s`; open `.25s` with `.2s` delay (:114-115) | yes |
| I09 | `.hit .thumb img` | `opacity .2s` (:135) | yes |
| I10 | reduced search | `sfade .2s ease-out` on `.sbar[data-open]`; transitions off (:142-147) | yes |
| I11 | `.poster` | `transform .15s`; `.card:active .poster` .96 (:165, :168) | yes |
| I12 | `.poster img` | `opacity .3s`; `.hi` `.4s` (:171, :173) | yes |
| I13 | `.play`, `.alt` | `transform .12s`; `:active` .96, .97 (:186-194) | yes |
| I14 | `.heart.pop svg` | `heartpop .45s cubic-bezier(.34,1.56,.64,1)`: .6, 1.25, 1; used for on AND off (:211-212, app.js:379) | yes |
| I15 | `.hero` | `pop .35s ease-out`: scale .92 and opacity 0 to rest (:220, :225) | yes |
| I16 | `.hero img.hi` | `opacity .4s` (:223) | yes |
| I17 | `.pill` | `transform .12s`; `:active` .94 (:248-250) | yes |
| I18 | `.eplink` | `transform .12s`; `:active` .97 (:259-260) | yes |
| I19 | `.bigplay:active` | scale .94, no transition (:298) | yes |
| I20 | `.sortfix` | `opacity .2s` (:315) | yes |
| I21 | `.seg-label`, `.seg-arrow` | `transform .12s`; `:active` .94 (:321, :332) | yes |
| I22 | `.seg-arrow svg` | `transform .38s cubic-bezier(.34,1.56,.64,1)`; `[data-dir=desc]` rotate 180 (:330-331) | yes |
| I23 | `.smenu` | `transform .38s` spring + `opacity .15s` + `visibility 0s .38s`; scale .5 + translateY(-10px); same curve open and close (:336-339) | yes |
| I24 | `.smitem:active` | scale .96, no transition (:342) | yes |
| I25 | `.vbtn` | `transform .12s`; `:active` .92 (:364-365) | yes |
| I26 | `.strip` | `opacity .2s` (:382) | yes |
| I27 | `.stplay` | `transform .12s`; `:active` .92 (:390, :395) | yes |
| I28 | `.mini` | `transform .45s linear`; `.holding` scale .94 (:402, :412) | yes |
| I29 | `.mini.holding::after` | `ringfill .45s linear` on the registered `--ring` angle (:413-414) | no (paint, every frame) |
| I30 | `.mini.fired` | `minipop .32s cubic-bezier(.34,1.56,.64,1)`: .94, 1.06, 1; JS removes the class after 320 ms (:415-416, app.js:626) | yes |
| I31 | `.tmenu` | `transform .38s` spring + `opacity .15s`; scale .6 (:433-436); no exit: `closeTileMenu` calls `el.remove()` (app.js:555) | yes |
| I32 | `.resume`, `.restart` | `transform .12s`; `:active` .97 (:450-460) | yes |
| I33 | global reduced motion | `*, *::before, *::after { transition-duration: .01s !important; animation: none !important }` (:301-303): kills every fade and the hold ring | |
| I34 | per-component reduced rules | `.smenu`, `.seg-arrow svg`, `.mini`, `.tmenu`, `.heart.pop svg`, `.sbar` (:142-146, :213, :347-350, :418, :443) | |

Not animated (checked): `.mbar` fill is a static `width: calc(var(--p) * 100%)` (:424); `.tmitem:active` and `.hit:active` change background only; `.sdot` changes colour only; the Favorites `.row` has native momentum and snap (`scroll-snap-stop: always`). JS timing that interacts: `LONGPRESS_MS = 450` (lib.js:740), the 320 ms `fired` removal (app.js:626), the 500 ms click swallow (app.js:620), the two-frame menu open (app.js:600-607, with the `elementFromPoint` cover check).

## 4. The spec: 38 rows

Columns: new duration (ratio to today), easing token, stagger, the "excited" extra, the reduced-motion variant, the sound event and when it plays. "Reduced" is what `--mv: 0, --spd: 1` gives (Phase B; normal speed, fades only) plus the named overrides. Sounds are silent under reduced motion per #32 Phase B; that is the sound agent's rule, restated here so nothing plays without its motion.

| # | Interaction (selector) | New duration (vs today) | Easing | Stagger | Excited extra | Reduced | Sound, cue |
|---|---|---|---|---|---|---|---|
| 1 | Press, round: `.round .vbtn .stplay .s-go .s-x .bigplay .seg-arrow` | down 180 ms (1.2-1.5x), up 380 ms (2.5-3x: spring tail) | down `--ease-press`, up `--ease-spring-big` | none | squash 1.07 wide x .88 tall, jelly release | no squash; pressed = opacity .78 | `tap`, at press-down |
| 2 | Press, pills: `.toggle button .pill .seg-label` | 180 / 380 | same | none | squash 1.04 x .90 | opacity .78 | `tap`, at press-down |
| 3 | Press, wide: `.play .alt .resume .restart` | 180 / 380 | same | none | flatten 1 x .92 (no width change: they are full width), bounce back to about 1.03 tall | opacity .78 | `tap`, at press-down; `play` for `.play`/`.resume` (row 25) |
| 4 | Press, media: `.card .poster`, `.eplink` | 180 / 380 | same | none | uniform .93 (no squash: it would stretch the picture), release bounce to 1.02 | opacity .78 | `tap`, at press-down |
| 5 | Recents tile tap: `.mini` | release 380 ms (was 450 linear) | `--ease-spring` | none | the tile bounces back after a tap | instant | `recents-tap`, at release when the reducer says tap |
| 6 | Recents hold: `.mini.holding` | 450 ms (= `LONGPRESS_MS`, not scaled), ring 450 ms | shrink `--ease-inout` to .86 (was .94 linear); shake 110 ms alternate, from 200 ms | none | shrink and shake while the ring fills: tension | ring stays (it is progress, and today's global rule wrongly removes it); no shrink, no shake | `longpress-start`, at 200 ms if still holding |
| 7 | Hold completes: `.mini.fired` | 480 ms (1.5x); JS timeout 320 to 480 | two chained `--ease-spring`: .86, 1.12, 1 | none | pop plus a ring burst (opacity 1 to 0, scale to 1.08) | fade only | `menu-open` with row 8, one play |
| 8 | Long-press menu opens: `.tmenu`, `.tmitem`, `.tscrim` | card 520 ms (1.37x); items 480 ms; scrim 260 ms | card `--ease-spring` from .5; items `--ease-spring`; icons `--ease-spring-big` | items 60 ms, first at 60 ms; icons +100 ms later | items pop in one by one, icons wiggle (-28 to 0 deg) | card and items fade in (130 ms) | `menu-open`, when `.open` is added |
| 9 | Long-press menu choose or dismiss: `.tmitem.picked`, `.tmenu.closing` | pick 480 ms; exit 240 ms (today none) | pick `--ease-spring`; exit `--ease-in-back` | none | chosen row pops 1.1; the card pulls back then shrinks away | instant removal (today's behaviour) | `menu-choose` on choose; `tap` on a scrim dismiss |
| 10 | Search opens: `.sbar`, `.s-go svg`, `.s-x`, `.vbtn`, `.sscrim` | width 640 ms (1.42x, token `--sdur`); X pop 480 at 300 ms; scrim 260 (no spin: owner) | width `--ease-spring-tiny` (iPad, 700 px and wider: `--ease-out`); X `--ease-spring` | X 300 ms, voice button 260 ms | the X pops in turning; the magnifier stays upright | plain fade, 200 ms (today's `sfade`) | `search-open`, at tap |
| 11 | **Dropped (owner).** Search key: no tick, the magnifier does not move | none | none | none | only the sound plays | none | `key`, on each `input` event |
| 12 | Search closes: `.sbar:not([data-open])` | width 580 ms (1.29x); inputs fade 220 (no spin: owner) | width `--ease-inout` (never undershoots the 80 px circle) | none | the X fades first; the magnifier stays upright | instant | `search-close`, at tap |
| 13 | Search result rows: `.found.fresh .hit` | 480 ms | `--ease-spring-soft`, translate only | 60 ms, rows 1 to 6 | rows hop up one by one, only when the list goes from empty to filled | fade | `key` (rides the key that produced them) |
| 14 | No results: `.snone` | 640 ms | `ease-in-out` keyframes | none | a gentle uh-oh shake that settles (12, 10, 7, 4 px) | fade, 320 ms | `error`, softest variant |
| 15 | Sort menu: `.smenu`, `.smitem` | open 520 ms (1.37x); close 240 ms (was 380 on the same spring) | open `--ease-spring`, close `--ease-in-back` | items 60 ms | items pop; closing pulls back first. Closing no longer overshoots | fade | `menu-open`, at open |
| 16 | Sort label swap: `.seg-stack > .cur`, `.seg-label > svg` | 480 ms; icon 560 (today instant) | `--ease-spring`, `--ease-spring-big` | none | the new name drops in, the icon twirls (40 deg, .4 to 1) | instant | `sort-change`, at choose |
| 17 | Sort arrow: `.seg-arrow svg` | 560 ms (1.47x) | `--ease-spring` | none | overshoots to about 212 deg and settles | instant | `sort-change`, at tap |
| 18 | Favorite on: `.heart.pop-on` | 640 ms (1.42x) | `--ease-spring-big` | none | from scale .2 and -26 deg to a 1.27 peak, plus a pink ring burst (`::after`, scale .5 to 2.4, fades) | ring fades in place; no scale | `favorite-on`, at tap |
| 19 | Favorite off: `.heart.pop-off` | 560 ms (today: the same pop as "on") | `--ease-spring` | none | squash 1.25 x .7 with a 10 deg droop, a sad sigh | instant | `favorite-off`, at tap |
| 20 | Footer toggle: `.toggle button[aria-pressed]` | 560 ms (today instant) | `--ease-spring-big` | none | the yellow blob pops, the label jellies (.78 x 1.3), the icon hops | blob fades | `footer-toggle`, at tap |
| 21 | Home posters arrive: `.card.enter .poster` | 420 ms + stagger = 695 ms | `--ease-spring` | 25 ms, `--i` capped at 11 | rise 40 px, shrink to .8, tilt -3 / +3 deg alternately | fade | `footer-toggle` on a tab change; none on first load |
| 22 | Detail page opens: `.hero`, `.page h1`, `.meta .chips`, `.actions .resumebox .pills .sortseg.inline`, `h1 .heart`, `.tiles .ep` | hero 640 ms (1.83x); text 480 at 90, 150, 210 ms; heart 480 at 330 ms; tiles 370 | hero `--ease-spring-soft`; text `--ease-spring`; heart `--ease-spring-big` | tiles 28 ms from 160 ms, first 12 | the poster swoops up 56 px with a -5 deg tilt, the heart pops last | fades | `page-forward` at tap; `open` at 280 ms (the hero's first peak) |
| 23 | Page back: `body[data-nav=back] .hero` and the same leaves | as row 22 | as row 22 | as row 22 | the poster slides in from the left (-64 px, +4 deg) | fades | `page-back`, at tap |
| 24 | Season pills and episode tiles: `.pill[aria-pressed=true]`, `.tiles .ep:nth-child(-n+12)` | pill 480; tile 370 | `--ease-spring-big`, `--ease-spring` | 28 ms | the new pill jellies (.8 x 1.25); tiles hop in | fades | `sort-change` on a season pick; none when it rides row 22 |
| 25 | Play and the player opens: `.player .pstage .round.close .ptitle` | stage 640 ms (today instant); close 480 at 160 ms; title 480 at 120 ms | stage `--ease-spring-soft` from .86; close `--ease-spring-big` | 120, 160 ms | the picture bounces in, the close button spins in; no opacity on the video box | cut (instant) | `play`, at tap |
| 26 | Fullscreen exit: `.pstage.settle` | 480 ms | `--ease-spring` from .94 | none | the picture settles like a pillow (entering fullscreen is the OS's own motion) | none | `fullscreen`, on `fullscreenchange` (enter and exit) |
| 27 | Player closes: `.player.closing .pstage`, `.round.close:active svg` | exit 240 ms (today instant); close icon turns 90 deg | `--ease-in-back`; `--ease-spring-big` | none | the picture shrinks away. Optional: if Phase B will not delay `hidden`, ship the icon turn only | instant | `page-back`, at tap |
| 28 | Player error: `.perr` | 640 ms | `ease-out` keyframes | none | rises 40 px, bounces, shakes its head (12, 9, 5 px) | fade, 320 ms | `error`, at show |
| 29 | Big play idle pulse: `.bigplay` | 1400 ms x 1 (Phase B; Phase A had x 3) = 2.8 s at half speed, then rests | `--ease-inout` | none | breathes 1.1 once | removed (decorative) | none (the tap is row 25) |
| 30 | Back button: `.round.back` | down 180, up 380 | as row 1, on the arrow only | none | the arrow bumps 7 px left and squashes .82 | opacity .78 | `page-back`, at tap |
| 31 | Notch slide in (v5.4, #35; the notch PART only since v5.14, #46): `.strip.arrive` (`notch-drop`). The thin black strip along the top edge is a separate static element (`#topband`) and is never animated; the notch part runs up under it (the strip is painted above, `--z-band`), is `#000` at 100% down to the strip's lower edge and fades to 80% at the bottom, so it slides in from under the strip with no seam | 1100 ms | linear between keyframes, each segment eased | none | the whole black notch part falls from above the edge (-115%), lands at 34% stretched 10% (`scaleY`, top anchored: `transform-origin: 50% 0`), then rebounds 0.94, 1.04, 0.985, 1.01 and settles (four oscillations) | fade | none |
| 31b | Notch tiles arrive: `.arrive .stplay`, `.arrive .mini` | 480 ms, starting when the notch lands (34% of 1100 ms) | `--ease-spring` | 28 ms, `--i` capped at 5 | tiles drop in one at a time after the landing | fade | none |
| 31c | Notch slide out (v5.4, #35): `.strip.leaving` (`notch-out`), added when Home is left | 650 ms | anticipation then accelerate | none | the shape hangs 7% lower for 24% of the time (anticipation), then pulls up and out (-118%, squashed .95) fast and ends hidden (`forwards`, the only fill besides ringfill and row-tilt) | fade | none |
| 32 | Progress bar: `.mbar::before` | 700 ms at 200 ms (today static) | `--ease-out`, `clip-path: inset()` both ends | none | the white bar wipes in from the left | removed (decorative) | none |
| 33 | Poster image: `.poster img.in`, `.hi` | 520 ms (1.73x), hi-res 600 (1.5x) | `--ease-out` | none | opacity plus a settle from 1.08, like a lens focusing | fade only | none |
| 34 | Glow colour: `body` `--c` | 900 ms (1.5x) | `ease-in-out` | none | a slow colour bloom | 450 ms | none |
| 35 | Row scroll tilt (optional): `.row .card.small .poster` | scroll-driven | linear over `view(inline)` | none | edge posters tilt 38 deg, shrink .88, dim to .55 | removed | none |
| 36 | Voice button: `.vbtn`, `.vbtn .wave` | pop-in 480 at 260 ms; waves 480 | `--ease-spring` | none | spins in; the two sound waves slide in when turned on | fade | `tap` |
| 37 | Pull to refresh (v5.14, #46, replaces the #34 disc and the #45 circle): `#ptr`, ONE element, the conventional 12-spoke activity indicator, 28 px, thin, grey-white, no disc | follow: none (its opacity follows the pull, inline); spin 800 ms per turn at speed 1 (`--dur-spin`), linear, until the reload; fade out 220 ms (`--dur-fast`) | spin `linear`; fade `--ease-out` | none | it appears centred between the two corner buttons once the pull passes a 24 px dead zone and grows in opacity to full at the 150 px threshold; it does not move, scale or bounce; released past the threshold it spins steadily until the page reloads; released short it fades out; nothing else on the page moves | `--mv: 0`: no spin, it only fades | `page-forward` at release (past the threshold only), none before |
| 38 | Refresh: calm (v5.13, #45; the fade removed in v5.14, #46): `html[data-calm]` | none | none | none | after a pull-to-refresh (or watchdog) reload that lands on Home, the page returns still and fully drawn, in place: no notch drop, no tile stagger, no poster pop-ins, no progress wipe, no image fade-ins, no entrance on any other intro rule, and it is back at the top; there is no fade of the whole page either, because a body that starts at opacity 0 would hide the thin black top band from Safari's tint sampler | the same | none until the first touch; a cold launch from the icon and a first visit keep their intro and their sounds as designed |
| 39 | Footer toggle pops in on a first load (v5.17, #49): `html[data-pop]` `.toggle` (`toggle-pop`) | 900 ms (`--dur-pop-toggle`, 1.8 s at the shipped half speed), after the library is in and the first screen has been on for 250 ms (real time) | linear between keyframes, each segment eased (`--ease-out` in, `--ease-inout` to the dip, `--ease-out` out) | none | on a first load only (cold launch, first visit, plain reload; NOT a calm reload, tab switch, return from the player or bfcache restore) the toggle waits invisible (`visibility: hidden`: no taps, no focus) and pops in at its own centre: scale 0, 1.18 at 55%, .95 at 78%, 1; opacity 0 to 1 in the first 15%. If the page cannot call it in it appears anyway by a CSS fail-safe (`--dur-failsafe`, 3 s at the shipped speed) and a script fail-safe at 3 s, as a plain fade | `--mv: 0`: the plain fade (`fade-in`, `--dur-fade`) | `footer-toggle` (existing event) at the pop; quiet until audio is unlocked by a touch |

Sound events used: tap, longpress-start, menu-open, menu-choose, favorite-on, favorite-off, sort-change, search-open, search-close, key, footer-toggle, page-forward, page-back, open, play, fullscreen, error, recents-tap. All 18 are used. `error` is also paired with the no-results message (row 14); the sound agent should give that one its softest variant.

### Per-row compositor, will-change and hazard notes

"Props" are measured in the Simulator run (section 7) except where marked.

| # | Props animated | will-change | Hazards (section 6) |
|---|---|---|---|
| 1-4 | transform (opacity in reduced) | none | H03 (back button), H02 (`.eplink` in `.ep`), H08 |
| 5-7 | transform, rotate (shake), opacity (burst) | none | H04, H18 |
| 8-9 | transform, opacity | none in CSS; optional: JS adds it to `.tmenu` before append and removes it at `transitionend` | H15, H09 |
| 10-12 | width (the exception), transform, opacity | never on `.sbar` (width cannot be accelerated) | H05, H06 |
| 13-14 | transform, opacity | none | H07 |
| 15-17 | transform, opacity, visibility (discrete) | none | H09, H15 |
| 18-19 | transform, opacity | JS may set it on `.heart` at the tap and clear it at `animationend` | H11 |
| 20 | transform, opacity | none | H03, H17 |
| 21 | transform, opacity | none, and only the first 12 posters | H08, H13, H09 |
| 22-24 | transform, opacity | none | H01, H02, H09, H12, H13 |
| 25-29 | transform, opacity | MUST NOT on `.player`, `.pstage`, video | H10, H01 |
| 30 | transform | never on `.round.back` (backdrop-filter) | H03 |
| 31 | transform, opacity | MUST NOT on `.strip` | H03, H04, H13 |
| 32 | clip-path (the exception) | none | H20 |
| 33 | transform, opacity | none | H12 |
| 34 | `--c` (the exception) | none | H16 |
| 35 | rotate, scale, opacity (scroll-driven) | none | H18, H19 |
| 36 | transform, opacity | none | none new |
| 37 | transform, opacity, rotate | none (nothing on `#home`; `#ptr` is its own fixed layer) | H23 |
| 38 | none (animation-name none on the intro selectors) | nothing on `body` (H01, H25) | H24, H25 |
| 39 | scale, opacity (the individual properties, on the pill itself) | none (never the dock: its size and place do not change) | H26 |

Will-change policy: nothing in a stylesheet. The browser already promotes an element for the life of a running transform or opacity animation and releases it after. Optional JS-set hints, each removed at the end event: `.tmenu` (before it is appended), `.heart` (at the tap). Must never have it: `#home`, `.page`, `.player`, `.pstage`, `video`, `.strip`, `.toggle`, `.round.back`, `.sbar`, `.sresults`, `.row`, `.card`, and any poster in the grid (hundreds of layers, and iOS Safari's texture budget is about 100 MB).

## 5. Phase B work list

### Replace (delete these existing declarations; the new rules are in `motion.css`)

- `web/app.css:301-303` the global `*, *::before, *::after { transition-duration: .01s !important; animation: none !important; ... }` block. It defeats every row, and reduced motion should be fades, not nothing. Keep `scroll-behavior: auto`.
- The `transition: transform .12s/.15s` and `:active { transform: scale(...) }` declarations on `.toggle button`, `.round`, `.s-go`, `.s-x`, `.poster`, `.play`, `.alt`, `.pill`, `.eplink`, `.seg-label`, `.seg-arrow`, `.vbtn`, `.stplay`, `.resume`, `.restart`, `.bigplay` (:75-81, :85, :99-101, :109-112, :165-168, :186-194, :248-250, :259-260, :321, :332, :364-365, :390-395, :450-460, :298).
- `.sbar` `transition` (:95), `.sbar > input, .sbar > .s-x` opacity rules (:114-115), `.sscrim` transition (:88).
- `.hero` `animation: pop .35s ease-out` and `@keyframes pop` (:220, :225); `.hero img.hi` and `.poster img` transitions (:171-173, :223).
- `.heart.pop svg` and `@keyframes heartpop` (:211-213).
- `.seg-arrow svg` and `.smenu` transitions and the `.smenu` base transform (:330, :336-337), the reduced `.smenu` rules (:347-350).
- `.mini` `transition`, `.mini.holding { transform }`, `.mini.fired` `minipop` and the reduced `.mini` rule (:402, :412, :415-416, :418). Keep `ringfill` and the `--ring` property.
- `.tmenu` transform, opacity and transition (:433-436), the reduced `.tmenu` rule (:443).
- `body` `transition: --c .6s ease` (:39).
- `--sdur: 450ms` in `:root` (:20): `motion.css` redefines it as `var(--dur-search)`.
- Keep `@keyframes sfade` (:147): the reduced search bar uses it.

### JavaScript hooks (class and attribute toggles only; behaviour unchanged)

1. Heart (`app.js:379`): replace `b.classList.add('pop')` with `pop-on` when the new state is on, `pop-off` when off; remove both at `animationend`.
2. Long-press menu: `closeTileMenu` (`app.js:552-558`) adds `.closing` to the card, removes the scrim at once (so the page is live), and removes the card after 240 ms; set `menu = null` first as today. The chosen item gets `.picked` before the close. Change the `fired` removal from 320 to 480 ms (`app.js:626`).
3. Stagger indices: set `style="--i:n"` on the first 12 `.card` (class `enter`, added on a scope change and on the first render only, never on a re-render from `renderRows`), the first 12 `.ep`, the first 6 `.hit`, and the strip's `.stplay` and `.mini` (1 to 5).
4. `#found.fresh` when the result list goes from empty to filled (`app.js:~720`); removed when the query is cleared.
5. ~~`#finder.tick` on each `input` event~~ dropped (owner, no magnifier motion).
6. ~~`document.body.dataset.nav = 'back'`, deleted 900 ms later~~ replaced (5.1.2): a name that changes on a standing hero restarts it, so the direction is `data-arrive` on the page, set when the page is built (`showDetail`).
7. `#strip.arrive` on the first `renderStrip` and when `route()` returns to Home; remove it 800 ms later; never on `resize` or `orientationchange` (`app.js:660`).
8. `.pstage.settle` on `fullscreenchange` and `webkitendfullscreen`; optional `#player.closing` before `hidden = true` in `closePlayer`.
9. Sounds fire at the cue in the "Sound, cue" column, from the same handlers.
10. The existing test `tests/lib.test.mjs` pins z-index tokens and `-webkit-` prefixes; `motion.css` passes both rules by construction (no z-index literal, no new `backdrop-filter`). Run the suite once at landing.

## 6. Hazards (22)

Stacking, clipping and iOS Safari traps each new motion could trigger, with the fix already built into `motion.css` or named for Phase B.

| ID | Hazard | Fix |
|---|---|---|
| H01 | A transform, opacity below 1, filter or will-change on `#home`, `.page` or `.player` makes that box the containing block and a stacking context for its fixed children: `.strip` (and `#topband`) is inside `#home` (`index.html:48-49`), `.round.back` inside `.page`, `.round.close` inside `.player`. Their `--z-*` numbers stop meaning anything and their `position: fixed` stops being fixed. | Animate leaves only (hero, h1, rows, tiles, `.pstage`). Never the containers. |
| H02 | `.ep` has `content-visibility: auto`, which implies paint containment: the press overshoot of `.eplink` (up to about 1.02) is clipped at the `.ep` box. | `.ep { padding: 10px; margin: -10px }` (rule 2 of the stacking rules, same pattern as `.row`). Entrance animates `.ep` itself, which is not clipped by its own containment. |
| H03 | `backdrop-filter` surfaces (`.round.back`, `.toggle`, `.strip`): iOS Safari can drop or flicker the blur while the same element's transform or opacity animates. | Never transform the surface. `.round.back` squashes only its arrow. `.toggle` animates its children (`::before`, `.lbl`, `.e`). Since v5.4 `.strip` has no blur (solid #000), so it is the one surface that is itself animated (rows 31 and 31c); its fixed position and its clip-path are unaffected, and no ancestor is transformed. Check on a real iPad (the Simulator does not reproduce every backdrop bug). |
| H04 | `.strip` (the notch part) is clipped by one `clip-path: path()` (`notchPath` in lib.js: the body that runs up under the static strip, concave arcs concentric with the buttons and tangent to the strip's lower edge, rounded bottom), 8 px under the tiles (`NOTCH_BELOW`). A pop beyond that is cut. | Hold pop peak 1.12 (spring 1.13: 4.2 px on a 64 px tile) and ring burst scale 1.08; the arrival drops from above, where the clip hides it. |
| H05 | `.sbar` is `overflow: clip` with a 999 px radius: motion inside it is cut at the circle. | X pop uses `--ease-spring` (peak 1.13 x 64 = 72 px in an 80 px bar); there is no spin (owner), so nothing but the X moves inside the bar. |
| H06 | Search width: on iPad a 1.5% overshoot of about 1000 px is 15 px, past the 4 px margin to the screen edge; and on close an overshooting curve would go below 80 px and cut the magnifier. | At 700 px and wider the open curve is `--ease-out`; the close rule uses `--ease-inout` (no undershoot). The bounce lives in the X pop and the width only (owner, 2026-12-09: no magnifier spin). |
| H07 | `.sresults` clips to its padding box (18 px sides, 12 top) and fades with a mask; `.hit` has an inset ring that a scale would blur (rule 4); results are rebuilt on every keystroke, so an entrance would replay on every key. | Translate only (28 px, overshoot 2 px); `.fresh` class only when the list goes from empty to filled. |
| H08 | `.card.small` is the scroll-snap target in `.row`; a transform on it moves its snap area while it animates. The row clips to its padding (24 sides, 14 top, 34 bottom). | Animate `.poster` (the child), never `.card`; the overshoot stays inside the row's padding. |
| H09 | `fill-mode: forwards` or `both` on a transform animation keeps a layer and a stacking context after it ends. For example `.sortseg.inline` would then paint its menu under the tiles that follow it. | Every animation uses `backwards` (or none). The one exception is `row-tilt`, which needs `both` for a scroll timeline. |
| H10 | iOS drops or blacks video frames when an ancestor of the `<video>` has opacity below 1, a filter or will-change. | `.player`, `.pstage` and video take transform only (stage scale), no opacity; the title and close button, which are not ancestors, may fade. The player's black background cuts in; it does not fade. |
| H11 | `.heart svg` has a `drop-shadow` filter; scaling a filtered element to 1.27 rasterises at 1x and looks soft for about 200 ms. | Peak held at 1.27 (spring 33% of .8); optional `will-change: transform` set by JS at the tap and cleared at `animationend`. Check at 3x on the iPhone. |
| H12 | `.hero` is `overflow: hidden` with a radius and a glow shadow; WebKit stops clipping a child to a rotating parent's radius (stacking rule 6). | Rotation held to 5 deg; `isolation: isolate` and `border-radius: inherit` on the image are already there; keep them. |
| H13 | Layer budget (typical view under 30). Peak in this spec: Home arrival 12 posters, 6 notch tiles, 6 fixed controls = 24; detail page 6 text blocks, 12 tiles, hero, 3 controls = 22. | Caps: 12 posters (`--i` min 11), 12 tiles (`:nth-child(-n+12)`), 6 notch tiles. No grid-wide will-change. |
| H14 | An animation overrides a transition on the same property, and two animations on one element replace each other: hero or card entrance vs press; `.arrive .mini` vs `.mini.fired`. Today `.sbar > .s-x` (app.css:114) replaces `.s-x`'s transform transition (I07). | Entrances are short and end before a press; `.arrive` is listed before `.mini.fired` so the pop wins at equal specificity; `.sbar > .s-x` now carries both transitions. |
| H15 | The long-press menu needs an exit: `el.remove()` today. Its `visibility` delay (sort menu) must equal the exit time or the menu vanishes early. | `.closing` plus a 240 ms removal; the sort menu's `visibility 0s var(--dur-menu-out)` uses the same token. The rAF `elementFromPoint` cover check (`app.js:602-606`) still works: it runs while `.open` is added. |
| H16 | The `--c` tween repaints the full-screen glow on the main thread every frame; slower is longer. | Kept (900 ms). A compositor-only replacement is two stacked glow layers cross-fading by opacity; not needed unless a frame drop shows on the Pi-served page. |
| H17 | The toggle's yellow blob is a `::before` at `z-index: var(--z-under)`; it stays inside the pressed button only because that button is `z-index: 1` (a stacking context) and `.toggle` is isolated. | Do not remove `isolation: isolate` from `.toggle` or `z-index: 1` from the pressed button (app.css:70, :79). |
| H18 | Hold shake and row tilt use the individual `rotate` and `scale` properties, so they compose with `transform`. WebKit's compositor acceleration for these is unverified here. | Verify in Web Inspector Timelines on a device. If they run on the main thread, move the shake onto `.mini .ministub` with `transform: rotate()`. |
| H19 | Scroll-driven animation (`animation-timeline: view()`) needs Safari 26; a `rotateY` on an `overflow: hidden` rounded poster can lose its clip. | `@supports` guard, so older Safari shows a still row; the row is optional. It ran in the iOS 26.5 Simulator. |
| H20 | `clip-path` animation is a paint, not compositor, work. | Tiny element, 700 ms, once; both keyframe ends are `inset()` (an end of `none` would not interpolate). |
| H21 | The global reduced-motion block (:301-303) removes the hold ring, the only feedback that a hold is under way. | Delete the block (section 5); the ring is exempt from reduced motion. |
| H22 | A `hidden` toggle restarts every animation inside, which is wanted for pages and the player but would replay the Home posters each time Home is shown again. | Posters animate on `.enter`, a class JS adds on a scope change and the first render only. |
| H23 | Pull to refresh: the #34 disc (a disc, a spinning glyph, a pink ready state, two transitions) and the #45 circle (it followed the finger, flipped to a check and spun) were both called confusing and then "terrible" by the owner: an invented indicator. | The platform's own: the conventional 12-spoke activity indicator, thin and grey-white, 28 px, no disc, no colour, no text. One element, fixed in place; only its opacity follows the pull (inline); on release past the threshold a steady linear `rotate` until the reload, short of it a fade. Nothing else moves (a mutation observer saw only `#ptr`'s style change). |
| H25 | The thin black top band (#46): Safari colours its top bar from what is painted at the top edge at load and does not look again. In 5.13 the band was inside `#home`, `display: none` until script ran, hidden on detail pages and with search open, and the notch (a second source of black, on an iPad) dropped in from above the screen on a normal load, so at first paint the top edge was the purple page. After a calm reload the notch was already in place, which is why the bar was black after a pull-to-refresh and not after a normal refresh. | The band is a static element in `index.html`, first child of `body`, painted from the first byte (a rule in the head too), on every size, view and state, above every layer (`--z-band`), with no display, visibility, opacity, transform or animation rule on it or on `html`/`body`; nothing in the intro or the calm path may fade `body`. The notch's arcs run tangent into its lower edge. |
| H24 | Pull to refresh and the refresh around it (#45, amendment): the indicator was not the whole problem; the page around it moved too: the notch dropped in again, the tiles staggered, the posters popped in, the progress bars wiped, every image faded in (131 posters: 262 transitions) and the intro sounds played, so a refresh looked like a second launch. Measured on the 5.12.0 build, from the pull to 3 s after the new page: 22 animationstarts and 262 transitionruns. | A refresh is calm. The pull and the boot watchdog set `km.v1.calm` in sessionStorage just before `location.reload()` (a pure `markRefresh`, a window of 60 s); boot reads and clears it once (`takeRefresh`); if the reload lands on Home, `html[data-calm]` turns off the Home intros by selector (not `*`: presses, menus and the scroll-linked row tilt are untouched), `.enter` is not added, `arriveStrip` returns early (the notch is drawn, with no drop, when there are recents), image fades are off, no sound plays until the first touch, the page is scrolled to the top and fades in once (`body.calmfade`). The first click or hashchange ends it (`.enter` removed first, so lifting it starts nothing). During the pull the page is still: nothing redraws (`S.holdDraw`), the indicator is the only element that changes (30 style writes and 1 glyph swap, nothing else), and nothing sounds before the release. Measured after: pull 0 events, release 1 (the one spin), after the reload 3 (the one fade, and 2 scroll-linked `row-tilt` that only move when scrolled), 0 transitions. |
| H26 | The footer toggle's first-load pop (#49) must not move any layout and must not leave the toggle hidden: a scaled pill shows a square backdrop-filter box or flickers; a script that never runs leaves it invisible. | Only the individual `scale` and `opacity` move, on the pill (its offset size and the dock's rect were identical in every sampled frame); the blur follows the rounded pill through the whole scale (frame strip, no square box). Hidden is an animation that simply ends, never a fill mode, so the worst case is 3 s. |

## 7. Verification

The demo ran in the iOS 26.5 Simulator (iPhone 17 Pro, 402 px, and iPad Pro 11-inch M5, 834 px) through `~/.claude/lib/safari-dom.mjs --ios`. The page plays all 36 rows at once and samples `getAnimations({subtree: true})` per row every 30 ms for 3.6 s.

- Normal motion, iPhone and iPad: 36 of 36 rows had at least one running animation or transition; none had zero.
- Reduced-motion preview (`--mv: 0`, `--spd: .5`): 33 rows still show a fade or transition; rows 29, 32 and 35 (idle pulse, bar wipe, scroll tilt) have none, as specified.
- Properties seen across all rows: opacity, transform, rotate, scale (hold shake, row tilt), width (search), clip-path (bar wipe), `--c` (glow), visibility (sort menu, discrete). Nothing else.
- `linear()` and `animation-timeline: view()` both reported supported on iOS 26.5.

Not verified here, to do in Phase B on a real iPad and iPhone: the backdrop-filter surfaces under their children's motion (H03), frame rate (Web Inspector Timelines; target 55 fps or better with 90th percentile under 12 ms), layer count (under 30), whether the individual `rotate` and `scale` properties run on the compositor (H18), and iOS before 17.2 with the `cubic-bezier` fallbacks.

## 7. Phase B record (#32, v5.1)

Owner, 2026-12-09: "they all seem fine. dont spin the magnifyinv glass. slow all animations 0.5x". Applied as: `web/app.css` now ends with `motion.css` byte for byte (a test checks it) and the old per-rule transitions, `:active` scales and the global reduced-motion block are deleted.

1. **No magnifier motion.** `.s-go svg` has no transform, transition or animation in any state; `key-tick` and the `.sbar.tick` class are gone. The width tween and the X pop keep their bounce. Measured in Safari 26.5 (iOS Simulator): the magnifier's computed `transform` is `none` and its `animation-name` is `none`, closed and open.
2. **Half speed, once.** `--spd: 2` in `:root`; every duration token is `calc(Nms * var(--spd))`, so each token is the Phase A value times 2. A test fails if any `transition`, `animation` or duration token carries a bare time (the exceptions are the 200 ms hold-shake delay and a `0s` visibility switch). JS timers that wait for a motion go through `wait()` / `motionMs()`, which read the same token.
3. **The hold stays 450 ms.** `--hold: 450ms` equals `LONGPRESS_MS` and is not scaled; the ring (`ringfill`) and the press-squeeze use `var(--hold)`, so the ring still fills exactly as the hold counts. The shake starts 200 ms into the hold, also unscaled, because it is the hold's own feedback.
4. **Overshoot at the longer times.** The spring curves are `linear()` tables over normalised time, so the same peak (1.07 to 1.27 depending on the token) is reached at the same fraction of the duration; only the pace changes. At 2x the peaks last twice as long (a 1.27 heart peak is visible for about 0.4 s), which reads as a soft boing, not a jolt. The width spring on iPad stays `--ease-out` (no overshoot) at 700 px and wider.
5. **Overlaps.** Each sound starts with its motion: `item-opened` waits 280 ms x `--spd`, the hero's first peak; `long-press-start` plays at 200 ms with the shake; the hold-fired pop (0.96 s) and the menu (1.04 s) run together by design. The longest single stack is a Home arrival: 12 posters, last starts 11 x 50 ms = 0.55 s, ends at 1.39 s. `data-nav="back"` lasts 1.8 s (900 ms x `--spd`), the strip's `arrive` 1.6 s.
6. **Big play pulse** runs once (2.8 s). Three runs would be 8.4 s at half speed, over the 5 s WCAG 2.2.2 allows without a stop control.

Durations, before (the old `app.css`) and after (computed in Safari 26.5; the slowdown is exactly 2x the Phase A spec):

| Interaction | Before | After |
|---|---|---|
| Press release (toggle, round, pills, tiles) | 0.12 to 0.15 s, no bounce | 0.76 s spring (press-down 0.36 s) |
| Search opens (width) | 0.45 s | 1.28 s |
| Search closes (width) | 0.45 s | 1.16 s |
| X pop | 0.12 s | 0.76 s spring after a 0.44 s delay |
| Long-press menu opens | 0.38 s | 1.04 s (opacity 0.52 s), items 0.96 s, 0.12 s apart |
| Long-press menu closes | instant | 0.48 s |
| Hold (the ring) | 0.45 s | 0.45 s, unchanged |
| Hold released into the menu (pop) | 0.32 s | 0.96 s |
| Heart on / off | 0.45 s | 1.28 s / 1.12 s |
| Detail page hero | 0.35 s | 1.28 s (text blocks 0.96 s) |
| Home poster arrival (each) | none | 0.84 s, 0.05 s apart, 12 at most |
| Sort menu opens / closes | 0.38 s | 1.04 s / 0.48 s |
| Poster picture fade-in | 0.3 s | 1.04 s |
| Big play pulse | none | 2.8 s, once |

Not verified: real touch, real device frame rate, the iOS ringer switch (a Simulator has none), and Web Audio on a real iPad.

**5.1.2 restart fix.** Selectors changed so an animation starts only when a node is newly inserted: `.page[data-arrive=back] .hero`, `.tiles .ep.enter`, `.pstage.in` (then `.pstage.settle`), `.arrive .mbar::before`, and the hold ring's delayed fade. See `claudedocs/research/2026-12-09-motion-restarts/README.md`.
