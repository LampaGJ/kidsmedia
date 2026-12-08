# Long-press menu guard check (#24)

`menu-guard-check.js` runs in the iOS Simulator through `node ~/.claude/lib/safari-dom.mjs --ios --url <app> --eval-file menu-guard-check.js`.
It holds a strip tile for 520 ms with a synthetic touch PointerEvent, then raises what a real iPad adds around the opening:
a scroll event with no movement, the opener finger's own pointerdown on the scrim, a touchmove on the scrim, and the release.
It also checks hypotheses (b) and (d): the card is a direct child of body, no ancestor re-roots a fixed box
(transform, filter, backdrop-filter, contain, perspective, will-change), the card is on top at its own centre, z-index 60 against the footer's 18.

| step | old code (74045e8) | new code |
|---|---|---|
| menu open after the 520 ms hold | true | true |
| after a no-movement scroll event | **false** | true |
| after the opener finger's pointerdown on the scrim | false | true |
| after a touchmove on the scrim | false | true |
| after the release | false | true |
| after a later tap by another finger | false | false (a real outside tap still closes it) |
| card is child of body, no re-rooting ancestor, on top at its centre | yes | yes |

Result files: `menuguard-old*.json` (iPhone, iPad), `menuguard-new*.json`. Hypotheses (b) and (d) are ruled out by the last row.
Synthetic events, not real touch: the Simulator app is not installed here, so a real finger could not be driven.
