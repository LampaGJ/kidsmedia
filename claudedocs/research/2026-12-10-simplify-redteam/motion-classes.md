# Motion classes (issue #94)

Every use of `--spd`, `--spd-fast`, `--dur-*`, `--stagger*` and `--sdur` in `web/app.css` (and the copy in `web/secure.html`), and every `wait(` / `spd(` / `burst(` call in `web/app.js`, as they stand at a80b4a8 (build 5.55.0), each with the class that decides what the build does with it. Line numbers are at a80b4a8.

| class | meaning | rule in the build |
|---|---|---|
| X | removed: the second dial (--spd-fast), one multiplier replaces both dials | deleted | 
| M | motion: multiply by --spd where it runs | the duration is written `calc(var(--dur-x) * var(--spd))` where the motion runs | 
| F | opacity-only fade: real time | the duration is the bare real token (`--dur-fade`, `--dur-fast`, `--dur-fade-slow`, `--dur-swap`) | 
| D | delay that gates when a motion starts: real time | a bare time (`90ms`), never multiplied | 
| S | stagger step between siblings: multiply | `var(--i) * var(--stagger-x) * var(--spd)` | 
| C | choreography offset inside one scaled arrival: multiply | inside one `calc((...) * var(--spd))` | 
| P | pause or threshold: real time | a real-time token or constant (`--hold`, `--dur-failsafe`, the reduced-motion `--spd: 1`) | 
| T | JS timer that lands inside a scaled motion: waitMotion (multiply) | `waitMotion(base, fn, el)`: base x the `--spd` that `el` sees | 
| R | JS pause or threshold: wait (real) | `wait(ms, fn)`: real time | 

Counts at a80b4a8: X 1, M 98, F 27, D 16, S 13, C 3, P 10, T 13, R 2; 147 lines (css 131, js 16); a line with two parts counts once in each of its classes.

Other `setTimeout` calls in `web/app.js` (lines 40, 329, 498, 1127, 1131, 1132, 1466, 1495, 1563, 1566, 1661, 1664, 1730) never read `--spd`: each is a pause, a back-off or a threshold (the hold, the mash guard, the sync debounce, the toggle pop delay, the viewport fix-up), so they stay real time and are not rows.

## web/app.css

| line | use | class | note |
|---:|---|:-:|---|
| 323 | `--dur-fade` | F |  |
| 325 | `--dur-fade` | F |  |
| 356 | `--spd` | M | the wand breathing while the camera starts |
| 357 | `--dur-heart` | M |  |
| 358 | `--dur-jelly` | M |  |
| 359 | `--dur-shake` | M |  |
| 419 | `--dur-fade` | F |  |
| 476 | `--hold` | P | the long-press hold threshold (= LONGPRESS_MS), and the ring that shows it |
| 484 | `--dur-fast` | F |  |
| 487 | `--dur-release` | M |  |
| 490 | `--dur-notch` | M |  |
| 491 | `--dur-notch-out` | M |  |
| 492 | `--dur-pop` `--dur-notch` `--stagger-tile` | M+C+S | 34% of the notch drop: where the tiles follow |
| 493 | `--hold` `--spd` | M+D+P | hold-shake period multiplied; 200 ms start delay and the --hold ring real |
| 494 | `--dur-pop` | M |  |
| 526 | `--dur-pop` `--spd` | M+D |  |
| 571 | `--dur-fast` | F |  |
| 572 | `--dur-spin` | M |  |
| 715 | `--spd` | M | the multiplier itself, set on :root |
| 716 | `--spd-fast` | X | the second dial: removed |
| 730 | `--hold` | P | the long-press hold threshold (= LONGPRESS_MS), and the ring that shows it |
| 731 | `--dur-press` `--spd` | M | token declaration; token declaration dur-press |
| 732 | `--dur-release` `--spd` | M | token declaration; token declaration dur-release |
| 733 | `--dur-fast` `--spd` | F | token declaration; token declaration dur-fast |
| 734 | `--dur-fade` `--spd-fast` | F | token declaration; token declaration dur-fade |
| 735 | `--dur-fade-slow` `--spd` | F | token declaration; token declaration dur-fade-slow |
| 736 | `--dur-pop` `--spd` | M | token declaration; token declaration dur-pop |
| 737 | `--dur-jelly` `--spd` | M | token declaration; token declaration dur-jelly |
| 738 | `--dur-spin` `--spd` | M | token declaration; token declaration dur-spin |
| 739 | `--dur-pop-toggle` `--spd` | M | token declaration; token declaration dur-pop-toggle |
| 740 | `--dur-failsafe` `--spd` | P | token declaration; token declaration dur-failsafe |
| 741 | `--dur-heart` `--spd` | M | token declaration; token declaration dur-heart |
| 742 | `--dur-menu` `--spd-fast` | M | token declaration; token declaration dur-menu |
| 743 | `--dur-menu-out` `--spd` | M | token declaration; token declaration dur-menu-out |
| 744 | `--dur-search` `--spd-fast` | M | token declaration; token declaration dur-search |
| 745 | `--dur-search-close` `--spd-fast` | M | token declaration; token declaration dur-search-close |
| 746 | `--dur-flip` `--spd` | M | token declaration; token declaration dur-flip |
| 747 | `--dur-page` `--spd-fast` | M | token declaration; token declaration dur-page |
| 748 | `--dur-card` `--spd` | M | token declaration; token declaration dur-card |
| 749 | `--dur-tile` `--spd` | M | token declaration; token declaration dur-tile |
| 750 | `--dur-shake` `--spd` | M | token declaration; token declaration dur-shake |
| 751 | `--dur-glow` `--spd` | M | token declaration; token declaration dur-glow |
| 752 | `--dur-bar` `--spd` | M | token declaration; token declaration dur-bar |
| 753 | `--dur-notch` `--spd` | M | token declaration; token declaration dur-notch |
| 754 | `--dur-notch-out` `--spd` | M | token declaration; token declaration dur-notch-out |
| 755 | `--stagger` `--spd` | S | token declaration stagger |
| 756 | `--stagger-card` `--spd` | S | token declaration stagger-card |
| 757 | `--stagger-tile` `--spd` | S | token declaration stagger-tile |
| 758 | `--sdur` `--dur-search` | M | search bar width and right (layout tween) |
| 777 | `--dur-release` | M |  |
| 782 | `--dur-press` | M |  |
| 786 | `--dur-release` | M |  |
| 787 | `--dur-press` | M |  |
| 789 | `--dur-release` | M |  |
| 792 | `--dur-notch` | M |  |
| 793 | `--dur-notch-out` | M |  |
| 794 | `--dur-pop` `--dur-notch` `--stagger-tile` | M+C+S | 34% of the notch drop: where the tiles follow |
| 817 | `--dur-release` | M |  |
| 819 | `--hold` | P | the long-press hold threshold (= LONGPRESS_MS), and the ring that shows it |
| 820 | `--spd` | M+D | hold-shake period multiplied; its 200 ms start delay is the hold feedback, real |
| 823 | `--hold` | P | the long-press hold threshold (= LONGPRESS_MS), and the ring that shows it |
| 824 | `--dur-pop` | M |  |
| 826 | `--dur-pop` | M |  |
| 830 | `--dur-menu` `--dur-fade` | M+F |  |
| 833 | `--dur-menu-out` | M |  |
| 835 | `--dur-pop` `--spd` `--stagger` | M+D+S | the start delay of a stagger (the stagger step is its own row) |
| 836 | `--dur-jelly` `--spd` `--stagger` | M+D+S | the start delay of a stagger (the stagger step is its own row) |
| 837 | `--dur-pop` | M |  |
| 838 | `--dur-fade` | F |  |
| 845 | `--sdur` | M | search bar width and right (layout tween) |
| 847 | `--dur-search-close` | M |  |
| 849 | `--dur-fast` | F |  |
| 850 | `--dur-fade` `--spd-fast` | F+D | delay in the search bar choreography |
| 851 | `--dur-fast` `--dur-release` | F+M |  |
| 852 | `--dur-fade` `--spd-fast` `--dur-release` | F+D+M | delay in the search bar choreography |
| 853 | `--dur-pop` `--spd-fast` | M+D | delay in the search bar choreography |
| 854 | `--dur-fast` `--dur-press` | F+M |  |
| 855 | `--dur-fade` | F |  |
| 858 | `--dur-pop` `--stagger` | M+S |  |
| 861 | `--dur-shake` | M |  |
| 869 | `--dur-menu-out` | M | visibility switches off when the exit ends |
| 871 | `--dur-menu` `--dur-fade` | M+F |  |
| 873 | `--dur-pop` `--spd` `--stagger` | M+D+S | the start delay of a stagger (the stagger step is its own row) |
| 874 | `--dur-jelly` | M |  |
| 876 | `--dur-flip` | M |  |
| 880 | `--dur-heart` | M |  |
| 881 | `--dur-heart` | M |  |
| 882 | `--dur-jelly` | M |  |
| 891 | `--dur-jelly` | M |  |
| 892 | `--dur-jelly` | M |  |
| 893 | `--dur-jelly` | M |  |
| 899 | `--dur-card` `--stagger-card` | M+S |  |
| 902 | `--dur-page` | M |  |
| 906 | `--dur-pop` `--spd` | M+D |  |
| 907 | `--dur-pop` `--spd` | M+D |  |
| 908 | `--dur-pop` `--spd` | M+D |  |
| 909 | `--dur-pop` `--spd` | M+D |  |
| 911 | `--dur-tile` `--spd` `--stagger-tile` | M+D+S |  |
| 914 | `--dur-pop` | M |  |
| 918 | `--dur-page` | M |  |
| 919 | `--dur-pop` `--spd` | M+D |  |
| 920 | `--dur-pop` `--spd` | M+D |  |
| 921 | `--dur-pop` | M |  |
| 924 | `--spd` | M |  |
| 926 | `--dur-shake` | M |  |
| 933 | `--dur-fast` | F |  |
| 936 | `--dur-bar` `--spd` | M+C |  |
| 938 | `--dur-fade-slow` | F+M | the poster image: opacity fade real, transform settle multiplied |
| 940 | `--spd` | F | opacity-only image swap |
| 941 | `--dur-fade` | F |  |
| 942 | `--dur-glow` | M |  |
| 957 | `--spd` | P | reduced motion forces the multiplier to 1 |
| 962 | `--spd` | F |  |
| 965 | `--spd` | F |  |
| 980 | `--dur-failsafe` | P | the toggle fail-safe hide |
| 984 | `--dur-failsafe` | P | the toggle fail-safe hide |
| 985 | `--dur-pop-toggle` | M |  |
| 986 | `--dur-fade` | F |  |
| 994 | `--dur-fade` | F |  |

## web/secure.html

| line | use | class | note |
|---:|---|:-:|---|
| 20 | `--spd` | M | the multiplier itself, set on :root |
| 23 | `--dur-press` `--spd` `--dur-release` `--dur-fast` `--dur-pop` `--dur-spin` `--dur-card` | M+F | token declaration; token declaration dur-press |
| 24 | `--stagger-card` `--spd` | S | token declaration stagger-card |
| 50 | `--dur-fast` | F |  |
| 54 | `--dur-release` | M |  |
| 55 | `--dur-press` | M |  |
| 61 | `--dur-card` `--stagger-card` | M+S |  |
| 70 | `--dur-pop` | M |  |
| 78 | `--dur-release` | M |  |
| 80 | `--dur-press` | M |  |
| 90 | `--dur-spin` | M |  |
| 108 | `--spd` | P | reduced motion forces the multiplier to 1 |

## web/app.js

| line | use | class | note |
|---:|---|:-:|---|
| 57 | `spd(tok) reads the multiplier from :root` | M | becomes spd(el): read from the element the timer follows, uncached |
| 58 | `wait(baseMs, fn, tok) = setTimeout(motionMs(base x spd))` | R | becomes real time; waitMotion(baseMs, fn, el) is the scaled form |
| 63 | `wait(baseMs + 80, ...)` | T |  |
| 284 | `wait(1400, ...)` | T | removes .enter after the card entrance (420 ms + up to 11 x 25 ms at speed 1) |
| 414 | `burst(st, 'settle', 480)` | T | the class outlives its animation, then comes off: mirrors the motion end (+80 ms inside burst) |
| 673 | `burst(saveBtn, 'pop-on', 700)` | T | the class outlives its animation, then comes off: mirrors the motion end (+80 ms inside burst) |
| 674 | `burst(saveBtn, 'nope', 700)` | T | the class outlives its animation, then comes off: mirrors the motion end (+80 ms inside burst) |
| 697 | `burst(wand, 'nope', 700)` | T | the class outlives its animation, then comes off: mirrors the motion end (+80 ms inside burst) |
| 743 | `burst(wand, 'pop-on', 700)` | T | the class outlives its animation, then comes off: mirrors the motion end (+80 ms inside burst) |
| 1008 | `wait(650, ...)` | T | the notch slide-out ends hidden: mirrors notch-out (650) |
| 1049 | `burst(box, 'arrive', 1900)` | T | the class outlives its animation, then comes off: mirrors the motion end (+80 ms inside burst) |
| 1061 | `wait(240, ...)` | T | the long-press menu pop-out (240): mirrors dur-menu-out |
| 1134 | `burst(tile, 'fired', 480)` | T | the class outlives its animation, then comes off: mirrors the motion end (+80 ms inside burst) |
| 1438 | `wait(280, ...)` | T | item-opened sound at the hero's first peak (280 ms into the entrance) |
| 1520 | `wait(PULL_SPIN_MS, ...)` | T | how long the spinner is seen spinning (at speed 1) before the reload |
| 1523 | `wait(260, ...)` | R | #ptr.back opacity fade (220 ms, real): the class comes off after it |
