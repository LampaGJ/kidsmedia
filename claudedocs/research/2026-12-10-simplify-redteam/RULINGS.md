# Owner rulings for the arc (verbatim, dated)

Later stages (blank fan-out, graybeards, synthesis, implementers) treat these as constraints, not questions. Do not relitigate them.

1. 2026-12-10, in answer to the bare-html-css reviewer's F2 (stage1-bare-html-css.json: make the palm-rejection touchstart listener in initGuard passive and veto the tap at the click handler; the cost is that a palm drag then scrolls the page):
   "yes passive"
   Meaning: the palm-rejection check at web/app.js:1633 becomes a passive listener. Responsiveness wins over that bit of child-proofing. A palm or a second finger no longer blocks the page from scrolling; the tap itself is still vetoed at the click handler where the existing rule says so. Pinch zoom stays blocked by `touch-action: pan-x pan-y` and the viewport meta.

2. 2026-12-10, pace: "we should be able to do all this work more rapidly--lets take swags rather than being totally by the book".

3. 2026-12-09 (earlier, still in force), the owner's words only: "slow all animations 0.5x" (the `--spd: 2` token in web/app.css). Nothing else in this item is the owner's.

4. 2026-12-10, coordinator's decision (a reversible swag, NOT an owner ruling; the owner can undo it with one token): stage 1 measured that `--spd: 2` doubles the time until a tap's EFFECT is visible for menus, the search bar and page changes (sort menu 50% visible at 310 ms against 163 ms at speed 1; search bar 95% at 558 ms against 286 ms; page title after a poster tap 310 ms against 160 ms), while the pressed look is already 32 ms at both speeds. So the interaction-response transitions (pop-out and menu open, search expand, page enter, fades the child waits on) take a second token, `--spd-fast: 1`; every celebratory animation (bounces, hearts, wand, entrances, settle, sparkle) keeps `--spd: 2`. The synthesis keeps this as its own small commit with the token named in one place, so it can be reverted alone.

   SUPERSEDED, 2026-12-10, by issue #94 (animation speed is a per-object multiplier), on the owner's words "do not slow core tick speed to slow animations--instead slow the animations themselves via some multiplier we can apply locally on that object or globally!": `--spd-fast` and the tokens moved onto it in 9ed7f19 are gone. There is ONE multiplier, `--spd` (shipped value 2, on `:root`; reduced motion forces 1). It scales the motion (transform and keyframe durations, and the stagger steps) where the motion runs, so it can be set on one element or on `:root`. Real time, never multiplied: the delays that gate when a motion starts after a tap, the hold, the toggle pop delay, every JS pause or threshold, and opacity-only fades. The decision of this item (interaction responses at normal speed) is met by those real-time starts and fades, not by a second dial. The classification of every use is in motion-classes.md.
