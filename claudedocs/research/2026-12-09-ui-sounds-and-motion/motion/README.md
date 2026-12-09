# Motion spec for KidsMedia v5.1 (issue #32, Phase A "Motion")

A spec for making every animation in the web app slower, bouncier and more fun, plus a page that lets you feel it before it goes into the app. No file under `web/` or `docs/web-ui.md` was touched.

## Look at it

Open `demo.html` on the iPad or iPhone (it is one static file, no network):

- from a Mac on the same network: `python3 -I -m http.server 8791 --directory <this folder>` then open `http://<mac>:8791/demo.html`;
- or AirDrop the file and open it in Safari.

39 rows, one per interaction. Each has a Replay button. Press the real buttons too: every pressed state is live. The Speed slider is playback speed (default 0.5x, the shipped speed: `--spd: 2`; the times printed in each row are at 1x, so double them) and "Preview reduced motion" shows what a child with the iOS setting sees. The OS setting works as well. The hold ring (rows 6 and 7) is fixed at 450 ms on purpose: it is the long-press threshold, not decoration.

## Read it

- `motion-spec.md`: the inventory (34 entries), the 38-row spec table (duration, spring, stagger, extra, reduced variant, sound event and cue), the tokens, the Phase B work list, 24 hazards with fixes, the verification.
- `motion.css`: paste-ready tokens, keyframes and rules, using the app's own selectors.

## Decisions made (all reversible)

- Springs are real damped springs in `linear()` with a `cubic-bezier` fallback of matching overshoot. Four strengths: 1.5%, 7.8%, 17.9%, 33.3%.
- One knob per axis: `--spd` (time) and `--mv` (distance). Reduced motion is `--mv: 0`, so every entrance becomes a fade with no second rule set.
- Pages animate their leaves, never `#home`, `.page` or `.player`, because those hold fixed children (the notch, the back button) and the video.
- The search bar keeps its width tween but its bounce is on the X pop only (the magnifier never spins: owner, 2026-12-09), because a width overshoot would leave the screen on iPad.
- The hold is not slowed (behaviour, `LONGPRESS_MS`); the ring is kept under reduced motion because it is progress.
- Row 35 (scroll tilt on the Favorites row) is optional and Safari 26 only; row 27 (player exit) is optional.

## Rebuild

`python3 -I build-demo.py` joins `demo.template.html` and `motion.css` into `demo.html`. `python3 -I gen-springs.py` prints the spring tokens.

## Verified

iOS 26.5 Simulator, iPhone 17 Pro and iPad Pro 11-inch (M5), via `~/.claude/lib/safari-dom.mjs --ios --url .../demo.html#check`: 36 of 36 rows run an animation or transition; with reduced motion on, 33 still fade and the 3 decorative rows stop. Details and what is still to check on a real device are in `motion-spec.md` section 7.
