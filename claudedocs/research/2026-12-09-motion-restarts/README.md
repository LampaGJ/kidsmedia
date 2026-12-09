# Animations that start, stop and start again (#32 follow-up, build 5.1.2)

Owner, 2026-12-09, on a real device: "animations seem to start stop and repeat on button press/menu change". At `--spd: 2` every
animation is on screen twice as long, so a restart shows.

Method: `probe-animations.js` runs in the iOS Simulator (Safari 26.5, iPhone 17 Pro, 393x852 frame, synthetic clicks and pointer
events), logs `animationstart`, `animationcancel`, `transitionrun` and `transitioncancel` with the target element, and counts starts
per animation per interaction. A restart is the same animation starting again on content that was already on screen, or an animation
that is cut off before it ends. Logs: `log-before*.txt` (build 5.1.1), `log-after-run1.txt` and `log-after-final.txt` (5.1.2; rows 09,
10, 16, 17, 18 and 20 are from run 1, the other rows from the final run; the last edits, a longer class lifetime and the arrival
class, touch none of those rows).

## Starts per interaction, before and after

See the table in `docs/web-ui.md` ("Animations start once"). Numbers: 03/12/15/19 back to Home 15 to 11 starts, 20 redraw 6 to 0,
17 season pills 38 to 26, 18 show page sort 36 to 11, 07 direction arrow 2 to 1, 23 player close 2 to 0, 05 footer toggle cancels 9 to 2.

## What was wrong (each fixed at its source)

1. The Favorites row was rebuilt on every `renderRows()` (every return to Home, `pageshow`, `visibilitychange`, every sync that
   brought something new): new nodes, so every poster picture faded in again. Now the nodes are kept (`favNodes`).
2. The sort label (name and symbol) was rebuilt on every `paint()`: a direction flip, a tab change, a season pill or a sync replayed
   `label-in` and `icon-swap`. Now it is rebuilt only when the mode changes.
3. The episode tiles replayed `ep-in` on every redraw (season pill, sort). Now only a tile newly put in the list enters, at most 12.
4. The season buttons were rebuilt on every redraw, so every pressed one replayed `pill-pop`. Now they are built once and only
   `aria-pressed` changes.
5. The page hero's direction came from `body[data-nav=back]`, set and then deleted 1.8 s later: a changed `animation-name` on a
   standing node restarts it, so returning from the player replayed the hero twice (once at the back, once when the attribute went).
   Now the direction is `data-arrive` on the page, set with the page when it is built and never changed.
6. Search rows and their thumbnails were rebuilt on every key, and the "nothing found" row was a new node on every key (it shook
   again each key). Now rows are kept per title and there is one "nothing found" node.
7. `burst()` did not cancel the previous removal timer, so a second tap on a heart (or a hold) lost the end of its animation; the
   poster entrance cleanup was likewise one timer per call. Timers are now per element and class, and the class outlives its
   animation by 80 ms so the removal never cuts the last frame.
8. The recents ring flashed on every plain tap (it showed at once and was cancelled on release). Now it fades in 150 ms into the hold
   (the ring still fills over the whole 450 ms hold).
9. The player stage's `settle` never played (the entrance rule outranked it); had it played, ending it would have restarted the
   entrance. The entrance is now a class (`in`) dropped when it ends, and one fullscreen change settles once.
10. The progress-bar wipe replayed whenever Home was shown again; it now runs only inside the strip's arrival.
11. Grid re-sorts replaced all children even when the order was unchanged; now the DOM is touched only when the order changes.

## Left, on purpose

- A tap on a recents tile still starts and cancels the squeeze, the ring (invisible: it is in its 150 ms delay) and the shake (it
  starts at 200 ms); only the squeeze is visible. A hold that fires ends the squeeze and starts the pop: that is the choreography.
- The sort pop-out and the search bar start twice in a log that opens and closes them: those are two actions.
- A double tap on a heart cancels the first pop: the second tap restarts it, as asked.
- Rows leaving a narrowing search list, and cards hidden by the footer toggle, are cancelled when they leave.
- `row-tilt` cancels when Home is hidden: it is scroll-driven and invisible then.

## Not reproduced in the simulator

Real touch: `:active` (the press scale, the release spring) cannot be driven by synthetic events, so a press that ends before its
0.36 s press-down transition finishes (a normal tap) was not logged; by the CSS it reverses from where it is, which is the intended
squash and spring. Frame rate, and whether the owner's device shows more restarts than a Mac simulator, are untested.
