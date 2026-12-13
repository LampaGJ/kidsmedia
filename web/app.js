// @pocTriage: browser UI for the KidsMedia appliance (routing + rendering over library.json); not a data pipeline step.
// A poster grid, a detail page per movie or show, episode tiles. State (favourites, what was played, sorts) belongs to a
// PROFILE and lives on the Pi (/state/v1/); localStorage is the instant cache and an outbox feeds the sync (lib.js).
import {
  h, mediaPath, sortKey, runtime, epCode, durationOf,
  makeStore, KEYS, favKey, toggleFavorite, pickRandomEpisode, allEpisodes, randomPool, randomLabel,
  defaultSort, sortRows, titleGet, showEpisodes, toggleSeason, scoreText, rtText, scoreParts, factGroups, playPath, episodeRows, nextScope, pressedTab, searchHits, hitMeta,
  sortMenuModel, pullReady, pullFrame, PULL_SPIN_MS, markRefresh, takeRefresh, calmRoute, pullAxis, pullMayStart, GRID_SORTS, SHOW_SORTS, readSort, chooseSort, flipSort, artUrl, playHash, parsePlayHash, parsePlayLink, withErrorMessage, mediaErrorText, fileEntry, stillOf, buildMediaIndex, playerTitleParts, playerTitleText, fullscreenRoutes,
  DEVICE_KEY, GUEST, deviceFingerprint, startProfile, readIdentity, identityDecision, pkey, favEntryKey, recentEntryKey, sortEntryKey, playedEntryKey, favoritesOf, recentOf, sortsOf, playedMap,
  voicePromptOn, shouldPlayPrompt, withVoicePref, UI_KEY, fitCaption, stripRows, tileLabel, pressReducer, STRIP_GAP, LONGPRESS_MS, notchGeometry, notchPath, notchMode, stripFit, isLatestTile, TOGGLE_POP_DELAY_MS, TOGGLE_POP_FAILSAFE_MS, togglePopNext, WOBBLE_LEVELS, wobbleOf, withWobble, motionCapable, needsMotionPermission, tiltState, tiltStep, tiltAllowed, shakeMagnitude, shakeState, shakeStep, shakeAllowed, shakeTarget, NOTCH_PAD, playLayout, ROW_PAD, NOTCH_BELOW, tileWidth, backoffMs, migrationEntries, createProfileState,
  posEntryKey, posToWrite, posDue, fileProgress, startAt, clock, resumeTarget, unfinishedPaths, menuOptions, menuPosition, shouldCloseMenu, MENU_LABEL,
  motionMs, sameSequence, notchShouldShow, notchStep, PRESS_DOWN, pressSoundEvent, VIEWPORT_META, VIEWPORT_NUDGE, isZoomed, mashDue, isPalm, touchState, touchStep, tapAllowed, shouldReturnHome, anchorAction, GROWNUPS_HASH, SFX_LEVELS, sfxLevelOf, withSfxLevel,
  // the player's controls layer
  ctlState, ctlStep, ctlReveals, clickSwallowed, seekFraction, seekTime, keySeek, bufferedFraction,
  // the Apple TV hand-off (#105)
  ctlHold, ATV_DEVICES_URL, ATV_PLAY_URL, ATV_GET_TIMEOUT_MS, ATV_PLAY_TIMEOUT_MS, atvHandoffPosition, parseAtvDevices, parseAtvPlay, atvPlayBody, atvPollDelay, atvPlayFailText, atvPopupModel, atvPopupPlace,
  ATV_DONE_BEAT_MS, atvSavedPosition, atvAnchorPlace, dockInert,
  // magic mode: the wand
  cutoutBox, cutoutFrame, magicEntryUrl, magicStep, magicLook, magicReleases, magicRateState, magicRateStep, MAGIC_RATE_WINDOW_MS, magicSaveDetail, emitMagicSave,
  // magic mode: the scenes
  MAGIC_SAVE_EVENT, magicPresetsUrl, parseKeyframes, mergeKeyframes, saveKeyframe, sceneStep, scenePatches, magicKeyframe,
} from './lib.js?b=5.65.0';   // the ?b= build id is the same in index.html, sfx.js and below (a test checks it): a stale lib.js cached under another url can never pair with this file
window.__kmBoot = 1;           // the watchdog in index.html reads this: the module graph linked and this file is running

// Sound is optional. sfx.js is loaded on its own, after the page works, so a missing, stale or broken sfx.js (or no Web Audio at all) can only mean
// silence: it can never stop app.js from starting, and `sfx()` never throws.
let sfxPlay = null, sfxDownPlay = null, sfxShake = null, sfxWarm = null;
// A refresh is calm (v5.13, #45): after a pull-to-refresh (or the watchdog's) reload that lands on Home, nothing plays an intro: no entrance animation (html[data-calm], motion.css) and no sound until the first
// touch. calmOn ends at the first click or hashchange (endCalm); quiet ends at the first touch. A cold launch or a first visit never has the flag, so it keeps its intro as designed.
let calmOn = false, quiet = false;
try { calmOn = takeRefresh(sessionStorage, Date.now()) && calmRoute(location.hash); } catch { calmOn = false; }
quiet = calmOn;
if (calmOn) document.documentElement.dataset.calm = '1';
// The footer toggle pops in on a first load (#49): index.html's head script set html[data-pop="wait"] before the first paint (not on a calm reload). revealToggle changes it once: 'go' = the pop (library in,
// first screen on for TOGGLE_POP_DELAY_MS), 'plain' = the fail-safe fade if the page has not called it by TOGGLE_POP_FAILSAFE_MS after the first paint. After that it never animates again.
function revealToggle(kind) {
  const root = document.documentElement, next = togglePopNext(root.dataset.pop, kind);
  if (next === root.dataset.pop) return false;
  root.dataset.pop = next;
  if (next === 'go') sfx('footer-toggle');      // an existing event, no new clip; it is quiet until the first touch has unlocked audio, as every sound is
  return true;
}
setTimeout(() => revealToggle('plain'), Math.max(0, TOGGLE_POP_FAILSAFE_MS - (typeof performance !== 'undefined' ? performance.now() : 0)));
function endCalm() {
  if (!calmOn) return;
  calmOn = false;
  for (const e of document.querySelectorAll('.enter')) e.classList.remove('enter');      // so releasing the override cannot start their entrance now
  delete document.documentElement.dataset.calm;
}
const sfx = (event) => { try { return !quiet && sfxPlay ? sfxPlay(event) : false; } catch { return false; } };
const sfxDown = (event) => { try { return !quiet && sfxDownPlay ? sfxDownPlay(event) : false; } catch { return false; } };
function startSfx() {
  import('./sfx.js?b=5.65.0').then((m) => { m.initSfx(() => (S.ps ? S.ps.get(UI_KEY) : null)); sfxPlay = m.sfx; sfxDownPlay = m.sfxDown; sfxShake = m.playShake; sfxWarm = m.warmShake; if (W.mode === 2) { try { m.warmShake(); } catch { /* silent */ } } }).catch(() => { /* silent */ });
}

const $ = (s) => document.querySelector(s);
const store = makeStore();
const DEFAULT_C = '#6b4bd8';
// Two kinds of timer. wait(ms, fn) is real time: a pause or a threshold does not change with the animation speed. waitMotion(baseMs, fn, el) waits for a point INSIDE a motion that the CSS multiplies by --spd (2 = half speed):
// baseMs is that point at speed 1, and the multiplier is the one `el` sees, read fresh each time (it can be set on the element, on a parent or on :root, and it can change while the page runs).
const wait = (ms, fn) => setTimeout(fn, ms);
const spd = (el) => parseFloat(getComputedStyle(el || document.documentElement).getPropertyValue('--spd')) || 1;
const waitMotion = (baseMs, fn, el) => setTimeout(fn, motionMs(baseMs, spd(el)));
/** Restart a one-shot class animation: off, reflow, on, then off again after `baseMs` (at speed 1). */
const burstTimers = new WeakMap();   // element -> { class: timer }: a second burst of the same class must cancel the first one's removal, or it would cut the new animation short
function burst(el, cls, baseMs) {
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  const t = burstTimers.get(el) || {}; clearTimeout(t[cls]); t[cls] = waitMotion(baseMs + 80, () => el.classList.remove(cls), el); burstTimers.set(el, t);   // +80: the class outlives its animation, so the removal never cuts the last frame
}
/** Put these nodes in this parent, in this order, and touch the DOM only when that is not already so. A replaceChildren of the very same nodes removes
 *  and re-inserts them, and a re-inserted node starts every CSS animation on it again (an entrance replaying on content that never left). */
function setChildren(parent, nodes) {
  if (sameSequence([...parent.children], nodes)) return false;
  parent.replaceChildren(...nodes); return true;
}
const iconNodes = new Map();   // glyph name -> its <span><svg> parsed once; icon() hands out clones, so the markup is parsed once per glyph, not once per use
const ICONS = {
  play: ['fill', playPath()],   // #78: the one Play path (lib.js: PLAY_SHIFT moves it left inside its box); every icon('play') uses it
  back: ['', 'M15 5l-7 7 7 7'],
  close: ['', 'M6 6l12 12M18 6L6 18'],
  tri: ['solid', 'M12 5.9l7.4 12.2H4.6z'],   // #85: the sort direction is a solid triangle (up = ascending, down = descending: the CSS turns it 180 degrees); it replaces the arrow, which nothing else used. 'solid' = filled and stroked with round joins: soft corners and the weight of the star beside it
  // #85: the sort modes are solid shapes in the 24 px box, filled, no outline ('fill'); holes are sub-paths drawn the other way round, so they are holes under either fill rule
  az: ['fill', 'M5.8 11.2L10.4 1.8H13.6L18.2 11.2H15.7L14.67 9.1H9.33L8.3 11.2ZM12 4.3L10.26 7.2H13.74Z M5.8 12.8H18.2V14.9L9.6 20.1H18.2V22.2H5.8V20.1L14.4 14.9H5.8Z'],   // A-Z: a bold A over a bold Z (replaces the book)
  calendar: ['fill', 'M6.2 5H17.8A3.2 3.2 0 0 1 21 8.2V17.8A3.2 3.2 0 0 1 17.8 21H6.2A3.2 3.2 0 0 1 3 17.8V8.2A3.2 3.2 0 0 1 6.2 5ZM6.6 10.2A1.4 1.4 0 0 0 5.2 11.6V17.4A1.4 1.4 0 0 0 6.6 18.8H17.4A1.4 1.4 0 0 0 18.8 17.4V11.6A1.4 1.4 0 0 0 17.4 10.2ZM7 3.3A1.1 1.1 0 0 1 9.2 3.3V6.6H7ZM14.8 3.3A1.1 1.1 0 0 1 17 3.3V6.6H14.8ZM13.3 12.8H15.7A.7 .7 0 0 1 16.4 13.5V15.9A.7 .7 0 0 1 15.7 16.6H13.3A.7 .7 0 0 1 12.6 15.9V13.5A.7 .7 0 0 1 13.3 12.8Z'],   // Year: the page with a filled header band (the top of the frame), two rings, and a solid square for the date
  hourglass: ['fill', 'M6.2 2.5H17.8A1.1 1.1 0 0 1 17.8 4.7H6.2A1.1 1.1 0 0 1 6.2 2.5ZM6.2 19.3H17.8A1.1 1.1 0 0 1 17.8 21.5H6.2A1.1 1.1 0 0 1 6.2 19.3ZM7 5.9H17C17 9.2 13.1 10.7 13.1 12C13.1 13.3 17 14.8 17 18.1H7C7 14.8 10.9 13.3 10.9 12C10.9 10.7 7 9.2 7 5.9Z'],   // Duration: two caps and the glass between them, pinched at the neck
  star: ['solid', 'M12 3.6l2.6 5.5 6 .8-4.4 4.2 1.1 6L12 17.2l-5.3 2.9 1.1-6-4.4-4.2 6-.8z'],   // #70: a solid star (the Score mode, in the button and in the pop-out row); no outline star in the sort UI
  list: ['fill', 'M10.4 5.1H19.1A1.4 1.4 0 0 1 19.1 7.9H10.4A1.4 1.4 0 0 1 10.4 5.1ZM10.4 10.6H19.1A1.4 1.4 0 0 1 19.1 13.4H10.4A1.4 1.4 0 0 1 10.4 10.6ZM10.4 16.1H19.1A1.4 1.4 0 0 1 19.1 18.9H10.4A1.4 1.4 0 0 1 10.4 16.1ZM3.5 6.5a1.5 1.5 0 1 1 3 0 1.5 1.5 0 1 1-3 0ZM3.5 12a1.5 1.5 0 1 1 3 0 1.5 1.5 0 1 1-3 0ZM3.5 17.5a1.5 1.5 0 1 1 3 0 1.5 1.5 0 1 1-3 0Z'],   // #85: the show page's own order (Season/Episode), solid like the other modes: three bars and three dots
  restart: ['', 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5'],
  dice: ['fill', 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zM8.5 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3zM15.5 6a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3zM8.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3zM15.5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3zM8.5 15a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3zM15.5 15a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3z'],   // #81: a filled rounded square with six pips cut out as holes (one path; the pips run the other way round and the CSS sets fill-rule: evenodd, so they are holes under either fill rule)
  check: ['', 'M5 12.5l4.5 4.5L19 7'],
  // #109: AirPlay Audio, the glyph of the AirPlay buttons (the player bar, the movie row, the episode cards): a dot, two open rings and the triangle under them, filled like its neighbours
  airplayaudio: ['fill', 'M14 11.7A2 2 0 1 1 10 11.7A2 2 0 1 1 14 11.7ZM7.9 15.94A5.9 5.9 0 1 1 16.1 15.94A1.1 1.1 0 0 1 14.57 14.36A3.7 3.7 0 1 0 9.43 14.36A1.1 1.1 0 0 1 7.9 15.94ZM5.26 18.68A9.7 9.7 0 1 1 18.74 18.68A1.1 1.1 0 0 1 17.21 17.1A7.5 7.5 0 1 0 6.79 17.1A1.1 1.1 0 0 1 5.26 18.68ZM12.6 15.92L16 21.08Q16.6 22 15.5 22H8.5Q7.4 22 8 21.08L11.4 15.92Q12 15 12.6 15.92Z'],
  heart: ['', 'M12 20.5s-8-4.9-8-11a4.5 4.5 0 018-2.8 4.5 4.5 0 018 2.8c0 6.1-8 11-8 11z'],
  // the player's controls layer
  pause: ['fill', 'M6 4.5h4v15H6zM14 4.5h4v15h-4z'],
  volume: ['', 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4.5 4.5 0 0 1 0 6M18.2 6.5a8 8 0 0 1 0 11'],
  muted: ['', 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5'],
  expand: ['', 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'],
  shrink: ['', 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5'],
  // magic mode: a solid wand (a rounded stick, its tip at the upper right) with three sparkles (four-point stars with curved sides); and the cutout controls' sliders (three thin lines with a round knob on each)
  wand: ['fill', 'M2.975 18.975L12.575 9.375A1.45 1.45 0 0 1 14.625 11.425L5.025 21.025A1.45 1.45 0 0 1 2.975 18.975ZM18 1.8Q18.6 5.4 22.2 6 18.6 6.6 18 10.2 17.4 6.6 13.8 6 17.4 5.4 18 1.8ZM7.2 2.4Q7.5 4.7 9.8 5 7.5 5.3 7.2 7.6 6.9 5.3 4.6 5 6.9 4.7 7.2 2.4ZM20.4 13.4Q20.65 15.35 22.6 15.6 20.65 15.85 20.4 17.8 20.15 15.85 18.2 15.6 20.15 15.35 20.4 13.4Z'],
  // the Apple TV button: the Apple TV app's badge, two colours (a near-black squircle with a light hairline rim, the Apple logo and a lowercase 'tv' in light gray), traced from the owner's reference image; a 'layers' entry is a list of [path, fill, stroke, stroke width] drawn bottom to top, so currentColor does not recolour it
  appletv: ['layers', [['M15.71 1.35C15.66 1.37 15.49 1.37 14.47 1.37C13.82 1.37 13.27 1.37 13.24 1.37C10.67 1.37 9.29 1.37 9.26 1.37C9.13 1.37 8.38 1.4 8.37 1.4C8.36 1.41 8.2 1.42 8.02 1.42C7.83 1.44 7.61 1.44 7.52 1.45C7.42 1.47 7.21 1.48 7.06 1.48C6.76 1.49 6.67 1.51 6.38 1.54C4.49 1.8 2.99 2.79 2.14 4.38C1.91 4.8 1.66 5.49 1.6 5.86C1.59 5.92 1.58 5.99 1.56 6.03C1.56 6.08 1.53 6.2 1.52 6.3C1.52 6.4 1.49 6.52 1.49 6.58C1.48 6.65 1.46 6.73 1.46 6.79C1.46 6.9 1.45 6.93 1.42 6.9C1.38 6.88 1.38 6.96 1.39 7.31C1.42 7.74 1.41 7.91 1.35 8.02C1.31 8.13 1.28 15.76 1.32 16.45C1.34 16.64 1.35 16.93 1.36 17.12C1.36 17.3 1.38 17.47 1.39 17.5C1.39 17.51 1.41 17.6 1.41 17.7C1.42 17.78 1.43 17.88 1.45 17.94C1.45 17.99 1.46 18.08 1.48 18.13C1.55 18.74 1.79 19.48 2.07 19.96C2.83 21.27 4.09 22.17 5.59 22.47C5.9 22.53 5.97 22.54 6.12 22.56C6.21 22.57 6.31 22.57 6.36 22.58C6.41 22.58 6.51 22.6 6.59 22.6C6.66 22.61 6.89 22.63 7.1 22.64C7.65 22.67 16.42 22.67 16.92 22.64C17.09 22.63 17.3 22.61 17.4 22.61C17.48 22.6 17.59 22.58 17.66 22.58C17.72 22.57 17.82 22.56 17.89 22.56C17.95 22.54 18.03 22.53 18.07 22.53C18.12 22.51 18.19 22.5 18.23 22.5C18.27 22.48 18.34 22.47 18.4 22.47C18.44 22.46 18.55 22.43 18.65 22.4C20.66 21.95 22.26 20.22 22.54 18.2C22.55 18.15 22.55 18.08 22.57 18.05C22.57 18.02 22.58 17.95 22.58 17.89C22.59 17.84 22.61 17.72 22.62 17.64C22.62 17.55 22.64 17.37 22.65 17.23C22.66 17.09 22.68 16.85 22.68 16.69C22.71 16.3 22.71 7.64 22.68 7.36C22.68 7.26 22.66 7.03 22.65 6.85C22.64 6.68 22.62 6.48 22.62 6.4C22.61 6.33 22.59 6.21 22.58 6.16C22.58 6.11 22.57 6.04 22.57 6.01C22.55 5.99 22.54 5.9 22.54 5.82C22.37 4.69 21.93 3.8 21.12 2.99C20.39 2.23 19.61 1.8 18.62 1.58C18.54 1.56 18.43 1.54 18.36 1.52C18.3 1.51 18.22 1.49 18.17 1.49C18.14 1.49 18.06 1.48 17.99 1.47C17.92 1.45 17.82 1.44 17.73 1.44C17.65 1.44 17.55 1.42 17.51 1.41C17.38 1.38 16.8 1.37 16.58 1.4C16.45 1.41 16.38 1.41 16.32 1.4C16.29 1.4 16.18 1.38 16.1 1.37C16.01 1.35 15.9 1.34 15.86 1.34C15.81 1.34 15.77 1.34 15.71 1.35Z', '#1c1c1e', 'rgba(255,255,255,.28)', .6], ['M8.39 6.97C7.7 7.11 7.14 7.6 6.87 8.32C6.82 8.45 6.79 8.67 6.79 8.82C6.79 9.02 6.79 9.02 7 9C7.86 8.93 8.6 8.04 8.6 7.1C8.6 7 8.57 6.94 8.54 6.94C8.54 6.94 8.47 6.95 8.39 6.97ZM12.08 8.09C12.05 8.11 12.05 8.14 12.05 8.82C12.05 9.21 12.05 9.53 12.05 9.55C12.03 9.57 11.89 9.57 11.59 9.57C11.24 9.57 11.16 9.57 11.14 9.58C11.11 9.63 11.12 10.51 11.16 10.54C11.17 10.56 11.24 10.56 11.61 10.56C11.97 10.56 12.03 10.56 12.05 10.57C12.06 10.59 12.06 11.34 12.06 12.49C12.06 14.49 12.06 14.62 12.15 14.9C12.28 15.45 12.58 15.72 13.23 15.84C13.54 15.9 14.4 15.89 14.49 15.82C14.5 15.81 14.52 14.88 14.49 14.86C14.49 14.85 14.39 14.86 14.27 14.86C13.67 14.91 13.38 14.73 13.32 14.26C13.28 14.02 13.3 10.57 13.33 10.56C13.35 10.54 13.54 10.54 13.93 10.54C14.24 10.54 14.49 10.54 14.5 10.54C14.52 10.53 14.52 9.62 14.5 9.58C14.49 9.57 14.37 9.57 13.9 9.57C13.33 9.57 13.33 9.57 13.32 9.53C13.3 9.5 13.3 9.32 13.3 8.8C13.32 8.22 13.32 8.11 13.3 8.09C13.25 8.06 12.11 8.06 12.08 8.09ZM8.25 9.13C8.02 9.16 7.78 9.23 7.37 9.39C6.9 9.57 6.82 9.57 6.36 9.39C5.65 9.11 5.27 9.08 4.77 9.24C2.81 9.89 2.59 12.8 4.35 15.12C4.95 15.92 5.39 16.07 6.22 15.72C6.75 15.48 7.16 15.48 7.79 15.74C8.56 16.03 8.99 15.9 9.55 15.22C9.9 14.75 10.2 14.25 10.38 13.77C10.39 13.73 10.42 13.66 10.44 13.63C10.47 13.56 10.46 13.53 10.31 13.45C9.58 13.06 9.17 12.28 9.27 11.47C9.35 10.92 9.66 10.41 10.12 10.09C10.23 10.01 10.23 9.99 10.13 9.88C9.71 9.34 8.93 9.03 8.25 9.13ZM15.2 9.58C15.2 9.6 15.23 9.71 15.28 9.83C15.33 9.96 15.38 10.09 15.39 10.15C15.43 10.27 15.54 10.57 15.64 10.83C15.67 10.93 15.72 11.06 15.74 11.11C15.75 11.16 15.8 11.29 15.83 11.39C15.87 11.48 15.93 11.65 15.96 11.74C16 11.86 16.06 12.02 16.09 12.12C16.13 12.22 16.19 12.38 16.22 12.48C16.26 12.59 16.3 12.72 16.34 12.77C16.35 12.83 16.39 12.91 16.39 12.95C16.4 12.99 16.45 13.11 16.48 13.22C16.53 13.35 16.58 13.47 16.6 13.5C16.6 13.55 16.63 13.61 16.65 13.66C16.78 14.02 16.82 14.18 16.84 14.23C16.86 14.28 16.91 14.39 16.94 14.49C17.04 14.77 17.07 14.85 17.1 14.94C17.12 14.99 17.17 15.12 17.2 15.22C17.23 15.32 17.3 15.5 17.33 15.59C17.43 15.87 17.34 15.84 18.08 15.84C18.79 15.84 18.74 15.85 18.79 15.69C18.82 15.58 18.95 15.24 18.98 15.12C19 15.09 19.05 14.96 19.08 14.86C19.11 14.77 19.18 14.59 19.21 14.49C19.24 14.39 19.29 14.26 19.31 14.21C19.33 14.16 19.37 14.03 19.41 13.94C19.47 13.76 19.59 13.43 19.63 13.3C19.63 13.27 19.67 13.19 19.7 13.12C19.72 13.08 19.75 12.98 19.76 12.93C19.78 12.88 19.83 12.75 19.86 12.65C19.89 12.56 19.96 12.38 19.99 12.28C20.02 12.18 20.07 12.05 20.09 12C20.11 11.97 20.15 11.84 20.19 11.73C20.22 11.63 20.27 11.5 20.28 11.45C20.3 11.4 20.33 11.34 20.33 11.29C20.35 11.26 20.4 11.14 20.45 11.01C20.53 10.75 20.56 10.69 20.64 10.46C20.71 10.27 20.8 9.99 20.89 9.78C20.97 9.55 21.02 9.58 20.33 9.57C19.59 9.57 19.67 9.55 19.62 9.73C19.59 9.81 19.55 9.91 19.54 9.96C19.52 10.02 19.41 10.4 19.28 10.8C19.15 11.22 19.03 11.58 19.03 11.61C19.02 11.66 18.98 11.76 18.97 11.83C18.94 11.91 18.9 12.02 18.89 12.07C18.87 12.12 18.84 12.22 18.82 12.28C18.81 12.35 18.77 12.44 18.76 12.49C18.74 12.54 18.71 12.64 18.69 12.7C18.68 12.77 18.64 12.87 18.63 12.91C18.6 13.01 18.5 13.34 18.42 13.56C18.4 13.64 18.37 13.74 18.35 13.77C18.35 13.82 18.32 13.9 18.3 13.97C18.29 14.03 18.25 14.13 18.24 14.18C18.21 14.29 18.14 14.49 18.14 14.54C18.12 14.62 18.06 14.6 18.03 14.51C18.01 14.47 17.98 14.34 17.95 14.23C17.91 14.12 17.86 13.97 17.85 13.9C17.75 13.6 17.69 13.42 17.65 13.29C17.62 13.17 17.57 13.04 17.51 12.83C17.49 12.77 17.46 12.67 17.44 12.62C17.44 12.59 17.41 12.49 17.38 12.41C17.36 12.35 17.33 12.25 17.31 12.2C17.31 12.17 17.2 11.81 17.07 11.39C16.94 10.98 16.82 10.61 16.81 10.56C16.79 10.51 16.76 10.41 16.74 10.35C16.63 9.96 16.52 9.62 16.5 9.58C16.47 9.55 15.22 9.55 15.2 9.58Z', '#e8e8ed']]],
  sliders: ['fill', 'M4.2 4.4h15.6a1.1 1.1 0 0 1 0 2.2H4.2a1.1 1.1 0 0 1 0-2.2ZM12.1 5.5a2.9 2.9 0 1 1 5.8 0 2.9 2.9 0 1 1-5.8 0ZM4.2 10.9h15.6a1.1 1.1 0 0 1 0 2.2H4.2a1.1 1.1 0 0 1 0-2.2ZM5.1 12a2.9 2.9 0 1 1 5.8 0 2.9 2.9 0 1 1-5.8 0ZM4.2 17.4h15.6a1.1 1.1 0 0 1 0 2.2H4.2a1.1 1.1 0 0 1 0-2.2ZM11.1 18.5a2.9 2.9 0 1 1 5.8 0 2.9 2.9 0 1 1-5.8 0Z'],
};
const icon = (name) => {
  let s = iconNodes.get(name);
  if (!s) {
    const [cls, d] = ICONS[name];
    s = h('span', { 'aria-hidden': 'true', style: 'display:contents' });
    const paths = cls === 'layers' ? d.map(([p, fill, stroke, sw]) => `<path d="${p}" fill="${fill}" stroke="${stroke || 'none'}"${stroke ? ` stroke-width="${sw}"` : ''}/>`).join('') : `<path d="${d}"/>`;
    s.innerHTML = `<svg viewBox="0 0 24 24" class="${cls}" width="32" height="32" data-g="${name}">${paths}</svg>`;
    iconNodes.set(name, s);
  }
  return s.cloneNode(true);
};

const S = { ps: null, media: new Map(), under: null, playing: false, cb: null, lib: null, v: '', movies: [], shows: [], items: [], byKey: new Map(), cards: new Map(), scope: 'all', cur: null, i: null, backHint: false, lastRand: null, lastTouch: 0 };
const art = (p) => artUrl(p, S.v);        // library.json urls carry ?v=<file hash>; old ones get the library version
const setColor = (c) => document.body.style.setProperty('--c', c || DEFAULT_C);
// Reads are synchronous on the profile's cached state (S.ps); every write is also queued for the Pi.
let pmemo = { state: null, n: -1, map: null };
const played = () => {                                    // { path: at } for every file of the catalogue marked played
  const st = S.ps.state();
  if (pmemo.state !== st || pmemo.n !== S.media.size) pmemo = { state: st, n: S.media.size, map: playedMap(st, S.media.keys()) };
  return pmemo.map;
};
const favorites = () => favoritesOf(S.ps.state());
const recent = () => recentOf(S.ps.state());
const sortOf = (view, allowed, dflt) => readSort(sortsOf(S.ps.state()), view, allowed.map((x) => x[0]), dflt);
const saveSort = (view, sort) => { S.ps.set(sortEntryKey(view), { key: sort.key, dir: sort.dir }); };
const lastPicks = () => store.get(pkey(S.ps.id, 'lastpick'), {});     // the last random pick per show stays on this device

/**
 * Segmented sort control: [ label v | triangle ] in one rounded pill. The label opens a springy menu of the keys; the
 * triangle flips ascending (points up) and descending (points down). It only holds the view state; onChange(sort) is told.
 * defs: [[key, label]]. Returns the element; el.paint(sort) re-draws it.
 */
const openMenus = new Set();
function closeMenus(except) { for (const c of openMenus) if (c !== except) c.setOpen(false); }
const SORT_ICON = { title: 'az', year: 'calendar', score: 'star', duration: 'hourglass', order: 'list' };   // #85: A over Z for A-Z, a calendar for Year, a star for Score, an hourglass for Duration; the show page's own order is a list (the closed control shows only this icon)
function sortControl(defs, cur, onChange, cls = '') {
  const el = h('div', { class: 'sortseg ' + cls, 'data-open': 'false' });
  const label = h('button', { type: 'button', class: 'seg-label', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  const arrow = h('button', { type: 'button', class: 'seg-arrow' }, icon('tri'));
  const menu = h('div', { class: 'smenu', role: 'menu', 'aria-label': 'Sort by' });
  const setOpen = (o) => {
    el.dataset.open = String(o); label.setAttribute('aria-expanded', String(o));
    if (o) { closeMenus(ctl); openMenus.add(ctl); } else openMenus.delete(ctl);
  };
  const ctl = { el, setOpen };
  label.addEventListener('click', () => setOpen(el.dataset.open !== 'true'));
  arrow.addEventListener('click', () => { sfx('sort-change'); onChange(flipSort(cur)); });
  let shownKey = null;
  el.paint = (sort) => {
    cur = sort;
    if (sort.key !== shownKey) paintMode(sort);        // the name, symbol and menu change only with the mode: a direction flip, a tab change or a sync must not replay the label's entrance
    if (arrow.dataset.dir !== sort.dir) {
      arrow.dataset.dir = sort.dir;
      arrow.setAttribute('aria-label', sort.dir === 'asc' ? 'Going up. Tap to go down' : 'Going down. Tap to go up');
    }
  };
  const paintMode = (sort) => {
    shownKey = sort.key;
    const text = defs.find((d) => d[0] === sort.key)[1];
    // The closed control shows only the current mode's ICON (A-Z, calendar, star, hourglass, list) and the direction triangle: no label, so it is the same
    // size whichever mode is chosen (#28, #34). The names live in the pop-out, which lists every mode, the current one marked and ticked.
    label.replaceChildren(icon(SORT_ICON[sort.key]));
    label.setAttribute('aria-label', 'Sort by ' + text + '. Tap to choose');
    menu.replaceChildren(...sortMenuModel(defs, sort.key).map((m) => h('button', {
      type: 'button', role: 'menuitemradio', 'aria-checked': String(m.selected), class: 'smitem' + (m.selected ? ' sel' : ''), 'data-key': m.key,
      onclick: () => { setOpen(false); if (!m.selected) { sfx('sort-change'); onChange(chooseSort(cur, m.key)); } } },
      icon(SORT_ICON[m.key]), h('span', { class: 'smname' }, m.label), m.selected ? icon('check') : null)));
  };
  el.append(label, h('span', { class: 'seg-bar', 'aria-hidden': 'true' }), arrow, menu);
  el.paint(cur);
  return el;
}
document.addEventListener('pointerdown', (e) => { for (const c of [...openMenus]) if (!c.el.contains(e.target)) c.setOpen(false); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });
const chips = (rec) => [scoreText(rec.score) && h('span', { class: 'chip' }, scoreText(rec.score)),
  rtText(rec.rt) && h('span', { class: 'chip rt' }, rtText(rec.rt))].filter(Boolean);

// ---------------------------------------------------------------- state --
const progressOf = (path) => fileProgress(S.ps.state(), path);
function recordPlayed(rec, kind, path) {
  // A play puts the title at the head of the recents strip; the file is marked played only when it is FINISHED (see savePos).
  // The recent entry also carries the played file (p), so the strip can show that episode's still; older entries have none.
  S.ps.set(recentEntryKey(kind + ':' + rec.id), { t: Math.floor(Date.now() / 1000), ...(path.length <= 200 ? { p: path } : {}) });
  renderStrip();
}

// ---------------------------------------------------------------- posters --
function poster(rec) {
  const wrap = h('div', { class: 'poster', style: rec.color ? `--pc:${rec.color}` : null });
  if (rec.poster) {
    const img = h('img', { src: art(rec.poster), alt: '', decoding: 'async', draggable: 'false', loading: 'lazy' });
    img.addEventListener('load', () => img.classList.add('in'));
    img.addEventListener('error', () => img.replaceWith(h('div', { class: 'tile' }, rec.title)));
    wrap.append(img);
  } else wrap.append(h('div', { class: 'tile' }, rec.title));
  return wrap;
}

function hero(rec) {
  const box = h('div', { class: 'hero' });
  if (rec.poster) {
    box.append(h('img', { src: art(rec.poster), alt: '', draggable: 'false', decoding: 'async' }));
    if (rec.posterHi && rec.posterHi !== rec.poster) {
      const hi = h('img', { class: 'hi', alt: '', draggable: 'false', decoding: 'async', fetchpriority: 'low', src: art(rec.posterHi) });
      hi.addEventListener('load', () => hi.classList.add('in'));
      box.append(hi);
    }
  } else box.append(h('div', { class: 'tile' }, rec.title));
  return box;
}

// ------------------------------------------------------------ poster captions --
// Fit every visible caption: one write (hidden probes with each word at the default size), one read (their widths and each
// caption's box), pure maths (fitCaption in lib.js), one write (size and text). Never breaks inside a word.
let capSig = '';
function fitCaptions() {
  const caps = [...document.querySelectorAll('.t[data-title]')].filter((e) => e.offsetParent !== null);
  if (!caps.length) return;
  const boxes = caps.map((e) => e.clientWidth), cheap = innerWidth + '|' + caps.length + '|' + boxes.join(',');   // the caption size follows the viewport width (app.css .t clamp) and each caption's own box, never its inline font size
  if (cheap === capSig) return;
  const probe = h('div', { class: 't', 'aria-hidden': 'true', style: 'position:absolute;visibility:hidden;left:-9999px;top:0;display:block;white-space:pre;overflow:visible;-webkit-line-clamp:none;max-height:none' });
  const words = caps.map((e) => e.dataset.title.split(/\s+/).filter(Boolean).map((w) => w.replace(/-/g, '\u2011')));   // a hyphen is no place to break either
  const uniq = [...new Set(words.flat()), ' ', 'a a', 'aa', '\u2026'];
  for (const u of uniq) probe.append(h('span', { 'data-w': u }, u), '\n');
  document.body.append(probe);                                                    // write
  const wmap = new Map(), base = parseFloat(getComputedStyle(probe).fontSize);    // read
  for (const sp of probe.querySelectorAll('span')) wmap.set(sp.dataset.w, sp.getBoundingClientRect().width);
  probe.remove();
  const space = wmap.get('a a') - wmap.get('aa'), ell = wmap.get('\u2026');
  capSig = cheap;
  const out = caps.map((e, i) => fitCaption({ widths: words[i].map((w) => wmap.get(w)), spaceW: space, ellW: ell, base, boxW: boxes[i] - 0.5 }));
  caps.forEach((e, i) => {                                                        // write
    const r = out[i], ws = words[i];
    e.style.fontSize = r.size < base ? `${r.size}px` : '';
    const text = ws.slice(0, r.shown).join(' ') + (r.truncated ? '\u2026' : '');
    if (e.textContent !== text) e.textContent = text;
    e.dataset.fit = r.fits ? '' : 'clipped';
  });
}
let capRaf = 0;
const scheduleCaptions = () => { cancelAnimationFrame(capRaf); capRaf = requestAnimationFrame(fitCaptions); };

// ------------------------------------------------------------------- home --
const kindOf = (rec) => (rec.seasons ? 'show' : 'movie');

function buildGrid() {
  const grid = $('#grid');
  for (const it of S.items) {
    const kind = kindOf(it);
    const a = h('a', { class: 'card', href: `#/${kind}/${it.id}`, draggable: 'false', 'aria-label': it.title }, poster(it),
      h('span', { class: 't', 'data-title': it.title }, it.title), h('span', { class: 'sub', hidden: true }));
    S.cards.set(kind + ':' + it.id, a);
    grid.append(a);
  }
}

/** Footer: Home has neither tab pressed; a detail page presses the tab of its own kind. */
function updateTabs() {
  const on = pressedTab(document.body.dataset.view, S.scope);
  for (const b of document.querySelectorAll('#tabs button[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === on));
}

function applyScope() {
  document.body.dataset.scope = S.scope;
  updateTabs();
  let shown = 0;
  for (const it of S.items) {
    const kind = kindOf(it);
    const ok = S.scope === 'all' || (S.scope === 'movies') === (kind === 'movie');
    S.cards.get(kind + ':' + it.id).hidden = !ok; if (ok) shown++;
  }
  const empty = $('#empty'); empty.hidden = shown > 0; empty.textContent = 'Nothing here yet';
  applySort();
  enterCards();
  renderRows();
  scheduleCaptions();
}
/** The first 12 visible posters bounce in, staggered: on a scope change and the first render only (a re-render never calls this), so the Home posters do not replay each time Home is shown again. */
let enterTimer = 0;
function enterCards() {
  clearTimeout(enterTimer);                                       // an earlier call's cleanup must not cut this call's animations
  const cards = [...document.querySelectorAll('#grid .card')];
  for (const a of cards) a.classList.remove('enter');
  if (calmOn) return;                                             // a refresh: the posters simply appear
  void document.body.offsetWidth;
  cards.filter((a) => !a.hidden).slice(0, 12).forEach((a, i) => { a.style.setProperty('--i', i); a.classList.add('enter'); });
  enterTimer = waitMotion(1400, () => { for (const a of cards) a.classList.remove('enter'); }, $('#grid'));
}

/** Sort the main grid (Title, Year, Score or Duration), remembered per view. The corner control is built once and re-painted. */
let gridSort = null;
function applySort() {
  const view = S.scope, sort = sortOf(view, GRID_SORTS, defaultSort('title'));
  if (!gridSort) {
    gridSort = sortControl(GRID_SORTS, sort, (next) => { saveSort(S.scope, next); applySort(); }, 'corner');
    $('#sortHost').append(gridSort);
  }
  gridSort.paint(sort);
  const sorted = sortRows(S.items, sort, titleGet);
  setChildren($('#grid'), sorted.map((it) => {
    const a = S.cards.get(kindOf(it) + ':' + it.id), sub = a.querySelector('.sub');
    const text = sort.key === 'year' ? (it.year ? String(it.year) : '') : sort.key === 'score' ? [scoreText(it.score), rtText(it.rt)].filter(Boolean).join('  ') : sort.key === 'duration' ? runtime(Math.round(durationOf(it))) : '';   // #85: under Duration the caption is the runtime (a movie's own, a show's typical episode: the median), nothing when it is unknown
    sub.textContent = text; sub.hidden = !text;
    return a;
  }));
}

function setScope(scope) {
  S.scope = scope;            // not stored: the box always starts on Home
  applyScope(); scrollTo(0, 0);
}

/** A small tile for the Favorites row. */
function smallCard(rec, href, sub, extra) {
  // Poster only, no caption: the picture is the label for a child; the name is for screen readers.
  return h('a', { class: 'card small', href, draggable: 'false', 'aria-label': sub ? `${rec.title}, ${sub}` : rec.title, ...extra }, poster(rec));
}

const favNodes = new Map();      // 'movie:id' | 'show:id' -> its <a>, kept for the life of the page: a redraw reuses the node, so its picture does not fade in again
function favCard(k, last) {
  const it = S.byKey.get(k);
  let a = favNodes.get(k);
  if (kindOf(it) === 'movie') { if (!a) favNodes.set(k, a = smallCard(it, `#/movie/${it.id}`, '')); return a; }
  // A favourite show plays a random episode in the browser straight from the tap (the play link is handled
  // inside the tap, see boot). The next pick is made after the tap, in place: the node stays, only its link changes.
  if (a && !a.dataset.stale) return a;
  const ep = pickRandomEpisode(it, last[it.id]);
  if (!a) {
    a = smallCard(it, playHash(ep.path), 'play a surprise episode', { 'data-path': ep.path });
    a.addEventListener('click', () => {
      store.set(pkey(S.ps.id, 'lastpick'), { ...lastPicks(), [it.id]: a.dataset.path });
      a.dataset.stale = '1'; setTimeout(renderRows, 0);
    });
    favNodes.set(k, a);
  } else { a.setAttribute('href', playHash(ep.path)); a.dataset.path = ep.path; delete a.dataset.stale; }
  return a;
}
function renderRows() {
  if (S.holdDraw) { S.drawPending = true; return; }               // a pull is in progress: nothing redraws under the finger (initPull runs it afterwards if the pull is let go short)
  const all = S.scope === 'all' && S.lib;
  const last = lastPicks();
  const favs = favorites().reverse().filter((k) => S.byKey.has(k));          // newest favorited first
  setChildren($('#favRow'), favs.map((k) => favCard(k, last)));
  $('#favs').hidden = !all || !favs.length;                                   // no favorites: nothing renders and no space is taken
  renderStrip();
}

/** The facts line as nowrap pieces, each carrying its trailing ' -', so a narrow tile wraps between pieces and never starts a line with a dash.
 *  The score leads: a lead part (score, Rotten Tomatoes) is plain inline text in the line's own colour and weight and
 *  keeps its aria-label. It shares a group with the part after it (factGroups): the group is one inline-block, so the two stay on a line together; only
 *  when the group is wider than the whole column does it wrap inside, and then only at its own separator, never inside a piece. */
function factNodes(parts) {
  const groups = factGroups(parts);
  return groups.flatMap((g, i) => {
    const lastGroup = i === groups.length - 1;
    const pieces = g.flatMap((x, j) => {
      const dash = lastGroup && j === g.length - 1 ? null : ' -';
      return [h('span', { class: 'nw' }, typeof x === 'object' ? h('span', { class: 'score', 'aria-label': x.label }, x.star ? icon('star') : null, x.text) : String(x), dash), j < g.length - 1 ? ' ' : null];   // #81: the score carries a white, filled star before the number; the star and the number are one nowrap piece
    });
    return [...(g.length > 1 ? [h('span', { class: 'grp' }, pieces)] : pieces), lastGroup ? null : ' '];
  });
}
const metaSpans = (parts) => h('span', { class: 'epmeta' }, factNodes(parts));

/** The movie page's facts line with the score chips inline at its end: the last fact and the chips share one nowrap piece, so the
 *  chips wrap together with it and never sit alone on a line. */
function movieFacts(parts, chipNodes) {
  const ps = parts.filter((x) => x !== null && x !== undefined && x !== '' && x !== 0);
  const box = chipNodes.length ? [h('span', { class: 'factchips' }, ...chipNodes)] : [];   // #109: the chips share one box as tall as the facts line, centred in it, so they sit level with the words at any font size
  const pieces = ps.map((x, i) => (i < ps.length - 1 ? [h('span', { class: 'nw' }, x + ' -'), ' '] : [h('span', { class: 'nw' }, String(x), ...box)])).flat();
  return h('p', { class: 'meta mfacts' }, ...(pieces.length ? pieces : [h('span', { class: 'nw' }, ...box)]));
}

// ------------------------------------------------------------------ play --
// The one way to play: a full-screen overlay with an HTML5 video. It is a history route (#/play/<path>), so Back and
// the iOS edge swipe close it. The video src is the relative /media/ url (nginx serves Range). Tapping a play link
// opens it synchronously inside the tap (see boot), which is what lets iOS start the video with sound.
const SAD = "Oops, this one won't play here.";
/** Follow a callback target once (success, cancel or error). Only targets parsePlayLink already vetted get here. */
function follow(target) {
  if (!S.cb || S.cb.done || !target) return false;
  S.cb.done = true; location.href = target;
  return true;
}
// The player (#29, #73) is ONE stage that fills the viewport, black behind, with three layers in one stacking order (the --z-pmedia, --z-pcam and --z-pctl tokens):
// the media layer (the <video>, no native controls), the camera layer (an empty hidden slot that magic mode fills later) and our controls layer (the close X,
// 'Show - Episode - S01E37', Play/Pause, the seek bar, AirPlay, Mute, Full screen), always on top and the only thing that receives taps. A movie's poster, facts,
// score and Restart are on the movie page underneath. Fullscreen is the STAGE's (enterFullscreen below), never the video's: a fullscreen video hides every other
// element, our controls included. Where there is no element fullscreen (iPhone), the stage's CSS fill is the fullscreen.
const fsActive = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
/** Ask for fullscreen on the STAGE (never the video), the first route that takes it. Returns true when a route was called without throwing (async rejections are swallowed). */
function enterFullscreen(stage) {
  if (fsActive()) return true;
  for (const route of fullscreenRoutes(stage)) {
    try { const r = stage[route](); if (r && r.catch) r.catch(() => {}); return true; } catch { /* this route refuses (no gesture): try the next */ }
  }
  return false;
}
function leaveFullscreen() {
  try { const r = (document.exitFullscreen || document.webkitExitFullscreen || (() => {})).call(document); if (r && r.catch) r.catch(() => {}); } catch { /* already out */ }
}
function lockPage() {                                        // the page under the player cannot scroll: the document is exactly the screen tall
  if (document.body.classList.contains('playing')) return;
  document.body.style.top = `${-scrollY}px`; document.body.classList.add('playing');   // #75: the lock only keeps the page still behind the video; it is let go at the top
}
function unlockPage() {
  if (!document.body.classList.contains('playing')) return;
  document.body.classList.remove('playing'); document.body.style.top = ''; scrollTo(0, 0);   // #75: the page underneath comes back at the top, not where it was
}
/** The picture settles like a pillow when it enters or leaves fullscreen (the player's own scale, never an ancestor of anything but the video: H10). */
let settledAt = -1e9;
function settleStage() {
  const st = document.querySelector('#player .pstage');
  const now = performance.now();
  if (!st || now - settledAt < 400) return;                  // one fullscreen change can raise both fullscreenchange and webkit*fullscreen: one settle and one sound
  settledAt = now;
  st.classList.remove('in');                                 // never leave the entrance behind to restart when the settle ends
  burst(st, 'settle', 480); sfx('fullscreen-enter');
}
/**
 * The Apple TV popup and the hand-off (#105, #109). ONE popup machine for the two places it hangs: the player's bar and a page's own button (the movie page's row, an episode card). It owns the list, the scan, the polling
 * and the refusal rows; the place it lives in is injected: mount(pop, scrim) puts them in the DOM, place(pop, target) positions the popup, hold(on) keeps a screen's chrome shown while it is open (the player's controls),
 * position(target) is the start place in seconds, canSend() says whether the screen under it is still there, and played({ id, close, mark }) is what a success means there. target = { btn, path() }: the button the popup hangs
 * from and the file it sends. The PRESS opens the popup (the cached list first, then one scan asked for and polled by the rule in lib.js (atvPollDelay)); nothing else on the page ever asks for a scan. A tap on a ready row
 * posts { id, path, position } to the box. Only an ok answer calls played; a refusal leaves the popup open with the box's own words on that row. Returns { toggle, open, close, place, stop, isOpen }.
 */
const atvKnown = { devices: [] };   // the last Apple TV list the box gave, shared by every popup of this page: a popup opens with these rows at once and the box's answer replaces them
function atvPicker({ id, mount, place: placeAt, hold = () => {}, position, canSend, played, scrimOn = 'pointerdown' }) {
  const msg = h('p', { class: 'patv-msg', role: 'status' }), rowsEl = h('div', { class: 'patv-list' }), more = h('p', { class: 'patv-more' });
  const pop = h('div', { class: 'patv', id, role: 'group', 'aria-label': 'Apple TVs', hidden: true }, msg, rowsEl, more);
  const scrim = h('div', { class: 'patv-scrim', hidden: true });                   // an outside press closes the popup and goes no further
  mount(pop, scrim);
  const st = { open: false, loaded: false, failed: false, scanning: false, gaveUp: false, devices: atvKnown.devices, sending: null, sent: null, fails: {} };
  let gen = 0, timer = 0, abort = null, sig = '', target = null, beat = 0;
  const spin = () => h('i', { class: 'patv-spin', 'aria-hidden': 'true' });
  const place = () => { if (st.open && target) placeAt(pop, target); };
  const rowEl = (r) => h('button', { class: 'patv-row', type: 'button', 'data-id': r.id, 'data-state': r.state, disabled: r.disabled, 'aria-busy': r.state === 'sending' ? 'true' : null,
    onpointerdown: () => { if (!r.disabled) sfx('menu-choose'); }, onclick: () => pick(r.id) },
  h('span', { class: 'patv-name' }, r.name), r.model ? h('span', { class: 'patv-model' }, r.model) : null, r.note ? h('span', { class: 'patv-note' }, r.note) : null, r.fail ? h('span', { class: 'patv-fail' }, r.fail) : null, r.ok ? h('span', { class: 'patv-ok' }, r.ok) : null);
  const paint = () => {                                                              // only when the words or rows changed: a row under a finger is never replaced by a poll that found nothing new
    const m = atvPopupModel(st), s = JSON.stringify(m);
    if (s === sig) return;
    sig = s;
    msg.replaceChildren(...(m.kind === 'looking' ? [spin()] : []), ...(m.text ? [m.text] : []));
    rowsEl.replaceChildren(...m.rows.map(rowEl));
    more.replaceChildren(...(m.more ? [spin(), m.more] : []));
    place();
  };
  const call = async (url, init, ms, outer) => {                                    // never throws: { json, error } where error is 'timeout' or 'network'
    const ac = new AbortController(), kill = () => ac.abort(), t = setTimeout(kill, ms);
    if (outer) outer.addEventListener('abort', kill);
    try {
      const r = await fetch(url, { ...init, signal: ac.signal, cache: 'no-store', credentials: 'same-origin' });
      let json = null; try { json = await r.json(); } catch { json = null; }
      return { json, error: null };
    } catch { return { json: null, error: outer && outer.aborted ? 'network' : ac.signal.aborted ? 'timeout' : 'network' }; }
    finally { clearTimeout(t); }
  };
  const load = async (refresh, my) => {                                              // true when the box answered with a list; the page's state changes only for the open popup it was asked by
    const r = await call(ATV_DEVICES_URL + (refresh ? '?refresh=1' : ''), { method: 'GET', headers: { accept: 'application/json' } }, ATV_GET_TIMEOUT_MS, abort.signal);
    if (my !== gen) return false;
    const d = parseAtvDevices(r.json);
    if (!d) { st.scanning = false; st.failed = !st.devices.length; return false; }
    st.loaded = true; st.failed = false; st.devices = d.devices; atvKnown.devices = d.devices; st.scanning = d.scanning; return true;
  };
  const run = async () => {
    const my = ++gen; abort = new AbortController();
    if (!st.devices.length) st.devices = atvKnown.devices;
    Object.assign(st, { loaded: false, failed: false, scanning: st.devices.length > 0, gaveUp: false, sent: null, fails: st.sending ? st.fails : {} });   // rows from the last list show at once with the 'looking for more' line under them
    sig = ''; paint();
    const cached = await load(false, my); if (my !== gen) return;                    // 1. the cached list, at once; a failure is not shown yet: the scan may still answer
    if (cached) paint();                                                             // the rows show now, not after the scan's answer too
    const t0 = performance.now();
    await load(true, my); if (my !== gen) return;                                    // 2. one scan, asked for by this press and by nothing else
    paint();
    const poll = () => {
      const wait = atvPollDelay(performance.now() - t0, st.scanning);
      if (wait == null) { if (st.scanning) { st.gaveUp = true; st.scanning = false; } paint(); return; }
      timer = setTimeout(async () => { await load(false, my); if (my !== gen) return; paint(); poll(); }, wait);   // 3. ask again every 2 s, for at most 45 s from the scan
    };
    poll();
  };
  const close = () => {
    if (!st.open) return;
    st.open = false; gen++; clearTimeout(timer); clearTimeout(beat); if (abort) abort.abort();
    pop.hidden = true; scrim.hidden = true; if (target) target.btn.setAttribute('aria-expanded', 'false'); hold(false);
  };
  const open = (t) => {
    if (st.open) return;
    target = t; st.open = true; sfx('menu-choose');
    t.btn.setAttribute('aria-controls', id);
    pop.hidden = false; scrim.hidden = false; t.btn.setAttribute('aria-expanded', 'true'); hold(true); place(); run();
  };
  const pick = async (rowId) => {
    const d = st.devices.find((x) => x.id === rowId), t = target;
    if (!d || !d.ready || st.sending || st.sent || !t || !canSend()) return;
    st.sending = rowId; st.fails = {}; paint();
    const at = position(t);                                                          // taken now: a film in the player plays on while the box talks to the Apple TV
    const r = await call(ATV_PLAY_URL, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(atvPlayBody(rowId, t.path(), at)) }, ATV_PLAY_TIMEOUT_MS, null);
    st.sending = null;
    const res = r.error ? { ok: false, error: r.error, message: '' } : parseAtvPlay(r.json);
    if (res.ok) {                                                                    // the Apple TV took the launch
      played({ id: rowId, close, mark: () => { gen++; clearTimeout(timer); if (abort) abort.abort(); st.sent = rowId; st.scanning = false; paint(); }, later: (ms) => { beat = setTimeout(close, ms); } });
      return;
    }
    st.fails = { [rowId]: atvPlayFailText(res) }; sfx('error'); paint();             // the popup stays, the row says why in the box's words
  };
  const toggle = (t) => (st.open && target && target.btn === t.btn ? close() : open(t));
  scrim.addEventListener(scrimOn, (e) => { e.preventDefault(); close(); });   // on a page the scrim closes on the click, not the press: it must still be there for the click that ends the tap, or that click would land on the card under it
  return { toggle, open, close, place, isOpen: () => st.open, contains: (n) => pop.contains(n) || n === scrim, stop: () => { st.open = false; gen++; clearTimeout(timer); clearTimeout(beat); if (abort) abort.abort(); } };
}
/** The press itself opens the popup, not the click after the release; a keyboard or a screen reader sends a click and no press (the player's rule, #105). */
function pressToggle(btn, toggle) {
  let lastDown = -1e9;
  btn.addEventListener('pointerdown', (e) => { if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return; lastDown = performance.now(); toggle(); });
  btn.addEventListener('click', () => { if (performance.now() - lastDown >= 700) toggle(); });
}
/**
 * The Apple TV popup on a page (#109): one for the whole page, built on the first tap. It hangs from the tapped button, solid, over the page; the player is not opened. The start place is this page's own saved place for
 * the file (0 when there is none). A success keeps the page, says "Playing on <name>" in the row, makes the player's success sound and closes the popup after a short beat (ATV_DONE_BEAT_MS).
 */
let pageAtv = null;
/** One plain read of the box's cached list a few seconds after the page is up (never a scan), so the first popup of the visit opens with rows. */
function warmAtv() {
  fetchT(ATV_DEVICES_URL, { headers: { accept: 'application/json' }, cache: 'no-store' }, ATV_GET_TIMEOUT_MS).then((r) => (r.ok ? r.json() : null)).then((j) => { const d = parseAtvDevices(j); if (d && d.devices.length && !atvKnown.devices.length) atvKnown.devices = d.devices; }).catch(() => {});
}
function pageAtvPicker() {
  if (pageAtv) return pageAtv;
  const root = document.documentElement;
  pageAtv = atvPicker({
    id: 'patv-page', scrimOn: 'click',
    mount: (pop, scrim) => { pop.classList.add('onpage'); scrim.classList.add('onpage'); document.body.append(scrim, pop); },
    place: (pop, t) => {
      const r = t.btn.getBoundingClientRect(), p = atvAnchorPlace({ btnLeft: r.left, btnRight: r.right, btnTop: r.top, btnBottom: r.bottom, vw: root.clientWidth, vh: root.clientHeight });
      if (!p) return;
      pop.dataset.side = p.side; pop.style.width = p.width + 'px'; pop.style.left = p.left + 'px'; pop.style.maxHeight = p.maxHeight + 'px'; pop.style.setProperty('--caret', p.caret + 'px');
      pop.style.top = p.top != null ? p.top + 'px' : 'auto'; pop.style.bottom = p.bottom != null ? p.bottom + 'px' : 'auto';
    },
    position: (t) => atvSavedPosition(S.ps.state(), t.path()),
    canSend: () => !S.playing,
    played: ({ mark, later }) => { mark(); sfx('favorite-on'); later(ATV_DONE_BEAT_MS); },   // the page stays: nothing to close but the popup, and it waits a beat so the row's words are read
  });
  const replace = () => pageAtv.place();
  addEventListener('scroll', replace, { passive: true }); addEventListener('resize', replace);
  addEventListener('hashchange', () => pageAtv.close());   // a page change (Back, a swipe, a link) takes the popup with it
  document.addEventListener('pointerdown', (e) => { if (pageAtv.isOpen() && !pageAtv.contains(e.target) && !(e.target.closest && e.target.closest('.atvpick'))) pageAtv.close(); }, true);   // a press anywhere else (the search button sits above the scrim) closes it
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pageAtv.isOpen()) { e.preventDefault(); pageAtv.close(); } });
  return pageAtv;
}
/** An Apple TV button for a page (#109): opens the popup from itself, never the player. getPath() is the file it sends (the movie page's follows the resume target). */
function atvPageBtn(getPath, cls, label) {
  const b = h('button', { type: 'button', class: 'atvpick ' + cls, 'aria-label': 'Apple TV', 'aria-haspopup': 'true', 'aria-expanded': 'false' },
    icon('appletv'), label ? h('span', { class: 'bl' }, label) : null);
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pageAtvPicker().toggle({ btn: b, path: getPath }); });
  return b;
}
function openPlayer(m, path, link) {
  stopPrompt();
  const box = $('#player');
  if (S.player) { if (S.flushPos) S.flushPos(); S.player.stop(); S.player.video.pause(); }  // a second play link while one is open: the first video must not play on behind the new one
  // The media layer (#73): the video with NO native controls (no `controls` attribute, ever), playsinline on every device (iOS must never take it to its own
  // full-screen player), no picture-in-picture and no native fullscreen button. Our controls layer is the only player UI, for every way a video starts.
  const session = new AbortController();                       // one per player: the listeners it puts on window and document take its signal, so the one abort in stop() removes them on every way out
  const video = h('video', { playsinline: '', preload: 'metadata', disablepictureinpicture: '', controlslist: 'nofullscreen', 'x-webkit-airplay': 'allow', 'aria-label': m.title });   // x-webkit-airplay: prefer video receivers (#74); never muted or audio-only by us
  video.disablePictureInPicture = true;
  if (link.autoplay) video.autoplay = true;
  // The picture (the episode still, else the poster) is drawn over the video until it is really playing; the native poster attribute
  // is not drawn reliably before the first frame, which can be black.
  const err = h('p', { class: 'perr', hidden: true }, SAD);
  let asked = !!link.autoplay;                               // fullscreen is asked once by default: at the start tap when it autoplays, else at the first Play tap
  const big = h('button', { class: 'bigplay', type: 'button', 'data-state': 'paused', 'aria-label': 'Play', onclick: () => { sfx('play-pressed'); if (!asked) { asked = true; enterFullscreen(stage); } toggle(); } }, icon('play'), icon('pause'));
  const pic = m.poster ? h('img', { class: 'pposter', src: art(m.poster), alt: '', draggable: 'false' }) : null;
  const fail = () => {                                       // a real media error: tell the Shortcut if it asked, else say so
    if (video.dataset.closed) return;                        // tearing the player down can raise an 'empty src' error: not a failure
    big.hidden = true;
    const code = video.error ? video.error.code : 0;
    if (link.xError && follow(withErrorMessage(link.xError, mediaErrorText(code)))) return;
    err.hidden = false; sfx('error');
  };
  // ---- resume and position (pos:<path> = { t, d }): written every 10 s of playing time, on pause, close, end, pagehide and hidden
  const prog0 = m.rec ? progressOf(path) : null;
  const target = startAt(link.t, link.resume, prog0);       // an explicit t from a deep link wins over the saved position
  let lastW = Math.floor(target), armed = false, finishedW = false;
  const savePos = () => {
    if (!m.rec || !armed || video.dataset.closed) return;
    const w = posToWrite(video.currentTime, video.duration, !!S.ps.state()[posEntryKey(path)]);
    if (!w || (finishedW && w.finished)) return;
    S.ps.set(posEntryKey(path), w.pos);
    if (w.finished) {
      finishedW = true; S.ps.set(playedEntryKey(path), true);
      const li = document.querySelector(`.ep[data-path="${CSS.escape(path)}"] .shot`);
      if (li && !li.querySelector('.seen-mark')) li.append(h('span', { class: 'seen-mark', 'aria-label': 'Watched' }, '✓'));
    } else finishedW = false;
    lastW = Math.floor(video.currentTime);
  };
  S.flushPos = savePos;
  video.addEventListener('timeupdate', () => { if (armed && posDue(lastW, Math.floor(video.currentTime))) savePos(); });
  video.addEventListener('pause', savePos);
  if (target > 0) {                                          // iOS can refuse a seek before metadata: set it then, and again at canplay if it did not stick
    const seek = () => { try { video.currentTime = Math.min(target, Number.isFinite(video.duration) ? video.duration : target); } catch { /* not seekable yet */ } };
    video.addEventListener('loadedmetadata', seek, { once: true });
    video.addEventListener('canplay', () => { if (video.currentTime < target - 1.5) seek(); }, { once: true });
  }
  let counted = false;
  video.addEventListener('play', () => { if (!counted) { counted = true; if (m.rec) recordPlayed(m.rec, m.kind, path); } });
  video.addEventListener('playing', () => { armed = true; big.hidden = false; err.hidden = true; if (pic) pic.hidden = true; });
  video.addEventListener('error', fail);
  video.addEventListener('ended', () => { savePos(); if (link.xSuccess) follow(link.xSuccess); });
  // ---- the controls layer (#73): ours, always on top. All state is the video's; the layer only paints it and calls play, pause and currentTime.
  const parts = playerTitleParts(m);
  const close = h('button', { class: 'round close', type: 'button', 'aria-label': 'Close the player', onclick: goBack }, icon('close'));
  // The names are one run of text that wraps over at most two rows (the box clamps it); the episode code is its own piece beside them, so it is never cut or wrapped.
  const dash = () => h('span', { class: 'psep', 'aria-hidden': 'true' }, '-');
  const title = h('h1', { class: 'ptitle', 'aria-label': playerTitleText(m) },
    h('span', { class: 'pnames' }, parts.filter((p) => !p.keep).map((p) => p.t).join(' - ')),
    ...parts.filter((p) => p.keep).flatMap((p) => [dash(), h('span', { class: 'pt keep' }, p.t)]));
  const clockL = h('span', { class: 'pclk', 'aria-hidden': 'true' }, '0:00'), clockR = h('span', { class: 'pclk', 'aria-hidden': 'true' }, '');
  const scrub = h('div', { class: 'pscrub', role: 'slider', tabindex: '0', 'aria-label': 'Where you are in the video', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, h('i', { class: 'pbuf' }), h('i', { class: 'pfill' }), h('i', { class: 'pthumb' }));
  const air = airplayBtn(path, 'pbtn pair');
  const mute = h('button', { class: 'pbtn pmute', type: 'button', 'aria-label': 'Sound off', 'aria-pressed': 'false', onclick: () => { sfx('footer-toggle'); video.muted = !video.muted; step('tap'); } }, icon('volume'), icon('muted'));
  const fsBtn = h('button', { class: 'pbtn pfs', type: 'button', 'aria-label': 'Full screen', 'aria-pressed': 'false', hidden: !fullscreenRoutes(document.documentElement).length,   // iPhone has no element fullscreen: the stage already fills the screen, so no button
    onclick: () => { if (fsActive()) leaveFullscreen(); else enterFullscreen(stage); step('tap'); } }, icon('expand'), icon('shrink'));   // the settle sound comes from fullscreenchange, once
  // magic mode (#87): the wand (always there while a video is in the player) and, only while magic runs, the button that opens the cutout controls, side by side at the start of the buttons group
  const wand = h('button', { class: 'pbtn pwand', type: 'button', 'aria-label': 'Magic', 'aria-pressed': 'false', 'data-state': 'off' }, icon('wand'));
  const cutBtn = h('button', { class: 'pbtn pcutbtn', type: 'button', 'aria-label': 'Magic controls', hidden: true }, icon('sliders'));
  const tvBtn = h('button', { class: 'pbtn ptv', type: 'button', 'aria-label': 'Apple TV', 'aria-haspopup': 'true', 'aria-expanded': 'false' }, icon('appletv'));   // #105: after the wand, always shown; it never fires on its own
  const ctl = h('div', { class: 'pctl', 'data-show': '1' }, close, title, big, err,
    h('div', { class: 'pbar' }, h('div', { class: 'pseek' }, clockL, scrub, clockR), h('div', { class: 'pbtns' }, cutBtn, wand, tvBtn, air, mute, fsBtn)));
  const cam = h('div', { class: 'pcam', hidden: true, 'aria-hidden': 'true', 'data-slot': 'camera' });   // the camera layer: hidden and empty until the first wand tap, pointer-events none; the cut-out child is drawn here
  const stage = h('div', { class: 'pstage in' }, h('div', { class: 'pmedia' }, video, pic), cam, ctl);
  box.replaceChildren(stage);
  const magic = magicMode({ cam, wand, cutBtn, video, path, signal: session.signal });
  wand.addEventListener('click', () => magic.tap());
  cutBtn.addEventListener('click', () => { sfx('menu-choose'); magic.openControls(); });
  video.addEventListener('ended', () => magic.stop('ended'));
  stage.addEventListener('animationend', (e) => { if (e.animationName === 'stage-in') stage.classList.remove('in'); });   // the entrance is over: dropped, so the settle can never fall back into it (#103: it runs on the media layers, never on the controls, and its end bubbles up to the stage)
  const toggle = () => {
    if (video.paused || video.ended) { err.hidden = true; const pr = video.play(); if (pr && pr.catch) pr.catch(playFail); } else video.pause();
  };
  const playFail = (e) => { if (e && e.name === 'NotAllowedError') step('pause'); else if (!e || e.name !== 'AbortError') fail(); };   // refused without a tap: the Play button waits, controls on
  // fade: shown while paused, hidden 3 s after play or the last touch; any tap brings them back (ctlStep in lib.js is the whole rule)
  let cs = ctlState(), hideT = 0, atvHeld = false;
  const step = (ev) => {
    cs = ctlHold(ctlStep(cs, ev, performance.now()), atvHeld); ctl.dataset.show = cs.shown ? '1' : '0';
    clearTimeout(hideT); if (cs.hideAt != null) hideT = setTimeout(() => step('fade'), Math.max(0, cs.hideAt - performance.now()) + 20);
  };
  // #103: the layer answers the press itself, not the click after the release. A press on the hidden, blank layer shows the controls and plays its sound now; the click that ends
  // that press is swallowed (ctlReveals and clickSwallowed in lib.js), so the Play button that appeared under the finger is not pressed by the tap that revealed it.
  let reveal = null;   // { id, up }: the press that brought the controls back, and when its finger lifted (null while down)
  ctl.addEventListener('pointerdown', (e) => {
    reveal = ctlReveals(ctl.dataset.show === '1', e.target === ctl) ? { id: e.pointerId, up: null } : null;
    if (reveal) sfx('tap-poster');
    step('tap');   // any press shows the controls and restarts the clock (a press on a control that is still fading out brings them back too)
  }, true);
  const lifted = (e) => { if (reveal && e.pointerId === reveal.id) reveal.up = performance.now(); };
  ctl.addEventListener('pointerup', lifted, true); ctl.addEventListener('pointercancel', lifted, true);
  ctl.addEventListener('click', (e) => {
    if (!reveal) return;
    const swallow = clickSwallowed(true, reveal.up, performance.now()); reveal = null;
    if (swallow) { e.preventDefault(); e.stopPropagation(); }   // capture phase on the layer: nothing under the finger sees this click
  }, true);
  // the Apple TV popup (#105): while it is open the controls stay shown (hold, as the seek bar does) and let go with a tap's clock when it closes
  const bar = ctl.querySelector('.pbar');
  const atv = atvPicker({
    id: 'patv',
    mount: (pop, scrim) => { bar.append(pop); bar.before(scrim); },                  // the popup is a child of the bar and sits above it, so the bar's own layout never changes; the scrim sits under the bar and the X, over the picture
    place: (pop, t) => {
      const b = bar.getBoundingClientRect(), r = t.btn.getBoundingClientRect(), s = stage.getBoundingClientRect();
      const p = atvPopupPlace({ barLeft: b.left, barRight: b.right, barTop: b.top, btnLeft: r.left, btnRight: r.right, topLimit: s.top });
      if (!p) return;
      pop.style.width = p.width + 'px'; pop.style.right = p.right + 'px'; pop.style.maxHeight = p.maxHeight + 'px'; pop.style.setProperty('--caret', p.caret + 'px');
    },
    hold: (on) => { atvHeld = on; step(on ? 'hold' : 'tap'); },
    position: () => atvHandoffPosition(video.currentTime, video.duration),
    canSend: () => !video.dataset.closed,
    played: ({ close }) => {                                                          // the Apple TV took the launch: only now does the film leave this screen
      if (video.dataset.closed || !S.player || S.player.video !== video) return;     // the child already left the player: the Apple TV plays, nothing here is left to close
      if (S.flushPos) S.flushPos();                                                  // this device's place is saved first
      video.pause(); close(); sfx('favorite-on'); goBack();
    },
  });
  const atvTarget = { btn: tvBtn, path: () => path };
  tvBtn.setAttribute('aria-controls', 'patv');
  pressToggle(tvBtn, () => atv.toggle(atvTarget));
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape' && atv.isOpen()) { e.preventDefault(); atv.close(); tvBtn.focus(); } });
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => atv.place()) : null;   // a turn, a resize or a full-screen change moves the bar: the popup follows it
  if (ro) ro.observe(stage);
  ctl.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') step('tap'); });                                       // a Mac pointer moving shows them too
  const paintPlay = () => { const on = !video.paused && !video.ended; big.dataset.state = on ? 'playing' : 'paused'; big.setAttribute('aria-label', on ? 'Pause' : 'Play'); };
  video.addEventListener('play', paintPlay);
  video.addEventListener('playing', () => { paintPlay(); step('play'); });
  video.addEventListener('pause', () => { paintPlay(); step('pause'); });
  video.addEventListener('ended', () => { paintPlay(); step('pause'); });
  video.addEventListener('volumechange', () => { mute.setAttribute('aria-pressed', String(video.muted)); mute.setAttribute('aria-label', video.muted ? 'Sound on' : 'Sound off'); });
  // the seek bar: pointer events on the bar only; a stray swipe elsewhere does nothing, a second finger cancels the scrub, a drag is applied when the finger lifts
  const lay = (p, t) => {
    const d = video.duration, known = Number.isFinite(d) && d > 0;
    scrub.style.setProperty('--p', String(p)); scrub.setAttribute('aria-valuenow', String(Math.round(p * 100)));
    clockL.textContent = clock(t); clockR.textContent = known ? '-' + clock(Math.max(0, d - t)) : '';
  };
  const paintTime = () => {
    if (drag) return;
    const d = video.duration, t = video.currentTime, known = Number.isFinite(d) && d > 0;
    const ranges = []; for (let i = 0; i < video.buffered.length; i++) ranges.push([video.buffered.start(i), video.buffered.end(i)]);
    scrub.style.setProperty('--b', String(bufferedFraction(ranges, t, d)));
    lay(known ? Math.min(1, t / d) : 0, t);
  };
  for (const t of ['timeupdate', 'progress', 'durationchange', 'loadedmetadata', 'seeked']) video.addEventListener(t, paintTime);
  let drag = null;
  const fracAt = (e) => { const r = scrub.getBoundingClientRect(); return seekFraction(e.clientX, r.left, r.width); };
  scrub.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || drag || (e.pointerType === 'mouse' && e.button !== 0) || !Number.isFinite(video.duration)) return;
    drag = { id: e.pointerId }; scrub.setPointerCapture(e.pointerId); scrub.classList.add('drag'); step('hold'); lay(fracAt(e), fracAt(e) * video.duration);
  });
  scrub.addEventListener('pointermove', (e) => { if (drag && e.pointerId === drag.id) lay(fracAt(e), fracAt(e) * video.duration); });
  const endDrag = (e, commit) => {
    if (!drag || e.pointerId !== drag.id) return;
    const f = fracAt(e); drag = null; scrub.classList.remove('drag'); step('tap');
    const t = commit ? seekTime(f, video.duration) : null;
    if (t != null) { video.currentTime = t; sfx('menu-choose'); }
    paintTime();
  };
  scrub.addEventListener('pointerup', (e) => endDrag(e, true));
  scrub.addEventListener('pointercancel', (e) => endDrag(e, false));
  ctl.addEventListener('pointerdown', (e) => { if (drag && e.pointerId !== drag.id) { drag = null; scrub.classList.remove('drag'); paintTime(); } }, true);   // a second finger: not a scrub, nothing is seeked
  // AirPlay (#74): this video is the one that casts. While casting the button is mint and every control still works (they drive this same element); a TV picked from a card's
  // button starts playing there at the saved place (the seek above is already queued for loadedmetadata, so it runs first); the debug report is window.__kmAir.
  air.disabled = AIR.avail === false;
  video.addEventListener('webkitplaybacktargetavailabilitychanged', onAirAvail);
  video.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => {
    const wireless = !!video.webkitCurrentPlaybackTargetIsWireless;
    air.classList.toggle('casting', wireless); airReport(video, 'wireless-changed');
    if (!wireless) return;
    asked = true;                                            // no local fullscreen is wanted while the picture is on the TV
    if (video.paused) { if (video.readyState >= 1) toggle(); else video.addEventListener('loadedmetadata', () => { if (video.paused) toggle(); }, { once: true }); }
  });
  for (const t of ['loadedmetadata', 'playing']) video.addEventListener(t, () => { if (video.webkitCurrentPlaybackTargetIsWireless) airReport(video, t); });
  S.player = { video, path, toggle, seekBy: (dir) => { video.currentTime = keySeek(video.currentTime, dir, video.duration); }, poke: () => step('tap'), stop: () => { clearTimeout(hideT); magic.stop('close'); atv.stop(); if (ro) ro.disconnect(); session.abort(); }, magic };
  if (m.rec) S.lastRand = { key: m.kind + ':' + m.rec.id, path };            // the surprise never repeats what was just played (#38)
  box.hidden = false; S.playing = true; S.cb = { link, done: false }; lockPage(); applyWobble();
  video.src = mediaPath(path);
  if (!link.autoplay) return;                                // autoplay=0: wait for the Play button, paused, controls on
  const pr = video.play();                                   // inside the tap: the video starts with sound, inline, on every device
  enterFullscreen(stage);                                    // the STAGE's route, in the same tap; on iPhone there is none and the stage's CSS fill is the fullscreen
  if (pr && pr.catch) pr.catch(playFail);
}
/** The player's keys, for a grown-up on a Mac: Space plays or pauses (a focused button keeps its own Space), left and right seek 10 s. One listener for the page. */
document.addEventListener('keydown', (e) => {
  const pl = S.player;
  if (!pl || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ') { if (e.target.closest && e.target.closest('button')) return; e.preventDefault(); pl.toggle(); pl.poke(); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); pl.seekBy(e.key === 'ArrowLeft' ? -1 : 1); pl.poke(); }
});
/** The Full screen button follows the real state, whoever changed it (the button, the Esc key, the iPad's own gesture). */
function paintFs() {
  const b = document.querySelector('#player .pfs'); if (!b) return;
  b.setAttribute('aria-pressed', String(fsActive())); b.setAttribute('aria-label', fsActive() ? 'Leave full screen' : 'Full screen');
}
for (const t of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(t, paintFs);
document.addEventListener('webkitfullscreenchange', settleStage);   // iPad Safari raises this one (the 400 ms rule in settleStage keeps one settle and one sound when both fire)
function closePlayer() {
  const box = $('#player');
  const video = box.querySelector('video');
  if (S.flushPos) { S.flushPos(); S.flushPos = null; }       // the last position goes in before the video is torn down
  if (S.player) { S.player.stop(); S.player = null; }
  if (fsActive()) leaveFullscreen();
  if (video) { video.dataset.closed = '1'; video.pause(); video.removeAttribute('src'); video.load(); }     // release the connection; for a cast this ends it too: the casting element is torn down and has no source (#74)
  box.hidden = true; box.replaceChildren(); S.playing = false; unlockPage(); applyWobble();
  renderStrip(); if (S.paintDetail) S.paintDetail();       // bars and the big PLAY follow what was just watched
}

// ------------------------------------------------------------------ magic mode (#87) --
// The wand in the player's controls switches the child's cut-out on over the movie: media at the bottom, the camera layer (.pcam, pointer-events none) above it, our controls on top.
// Nothing under /vendor/magic/ is asked for before the first wand tap. That tap loads the committed runtime (web/vendor/magic/, #86: the module MANIFEST.json names), mounts the bundle's
// own createLiveVideo({ source: 'camera' }) (video only: the bundle's own request for the camera says audio false, so there is no microphone and no echo) and its own controls panel (attachControls).
// The camera is released on every way out (lib.js MAGIC_STOPS and the wand tapped off): the stream's tracks stop and the cutout is disposed. The child's frame is placed by cutoutBox
// (lib.js, bottom centre, 45 percent of the stage height); the panel gets bigger targets through one style sheet added to its open shadow root. No words are on the page: the wand and the
// sliders are glyphs (the aria-labels are for a screen reader), and a refused or missing camera is one short shake of the wand. Debug state, not on screen: window.__kmMagic.
let magicMod = null, magicLoading = null;
function magicModule() {                                    // the runtime, once per page, from the entry MANIFEST.json names; first called by the first wand tap
  if (magicMod) return Promise.resolve(magicMod);
  if (!magicLoading) magicLoading = fetch('/vendor/magic/MANIFEST.json').then((r) => r.json()).then((mf) => {
    const url = magicEntryUrl(mf); if (!url) throw new Error('magic: no entry file in MANIFEST.json');
    return import(url);
  }).then((m) => (magicMod = m)).catch((e) => { magicLoading = null; throw e; });
  return magicLoading;
}
// ---- scenes (#89): the shared list of { t, preset } keyframes of one video, on the Pi (GET and PUT /state/v1/magic/presets?video=<path>, the same path string as pos:<path>; one list for every profile and device)
// The rules are pure (lib.js: presetAt, sceneStep, saveKeyframe, parseKeyframes, mergeKeyframes, magicKeyframe, scenePatches); this is the I/O, through the app's own timed fetch (fetchT) and its sync tick (runSync calls scenesRetry).
// The Pi checks only the shape and the size, so every preset read is parsed by the bundle's own SettingsPreset and a keyframe that does not parse is dropped, never repaired; what is saved is parsed the same way before it is kept.
const SCENES = new Map();   // video path -> { list: sorted keyframes (the Pi's as last read, ours laid over), loaded: the last read worked, out: keyframes saved here the Pi has not confirmed (kept for the session), busy }
const sceneRec = (path) => { let r = SCENES.get(path); if (!r) { r = { list: [], loaded: false, out: [], busy: false }; SCENES.set(path, r); } return r; };
const sceneParse = (m) => (x) => { const r = m.SettingsPreset.safeParse(x); return r.success ? r.data : null; };
async function sceneRead(path, m) {                         // the list from the Pi, parsed at the boundary; null when the Pi is not reached
  try {
    const r = await fetchT(magicPresetsUrl(path), { cache: 'no-store' }, 8000);
    return r.ok ? parseKeyframes((await r.json()).keyframes, sceneParse(m)) : null;
  } catch { return null; }
}
async function sceneLoad(path, m) {                         // when magic turns on: read the list again (another device's save appears now); never throws, never blocks playback
  const rec = sceneRec(path), got = await sceneRead(path, m);
  if (got) { rec.loaded = true; rec.list = mergeKeyframes(got, rec.out); }
}
async function sceneFlush(path) {                           // send what waits: the whole list in one PUT. Offline or a server error keeps it for the next sync tick; a list never read is read first so a save cannot wipe the others
  const rec = sceneRec(path), m = magicMod;
  if (!m || rec.busy || !rec.out.length) return;
  rec.busy = true;
  try {
    while (rec.out.length) {
      if (!rec.loaded) { const got = await sceneRead(path, m); if (!got) return; rec.loaded = true; rec.list = mergeKeyframes(got, rec.out); }
      const sent = rec.out.slice();
      const r = await fetchT(magicPresetsUrl(path), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keyframes: rec.list }), cache: 'no-store' }, 10000);
      if (!r.ok && !(r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429)) return;   // not reached or a server error: try again on the next tick
      if (!r.ok) console.debug('magic scenes: the Pi refused the list', r.status);                            // a 4xx will never succeed: keep it for this session only
      rec.out = rec.out.filter((k) => !sent.includes(k));
    }
  } catch (e) { console.debug('magic scenes', e); } finally { rec.busy = false; }
}
function scenesRetry() { for (const [path, rec] of SCENES) if (rec.out.length) sceneFlush(path); }   // the profile sync's tick calls this

/** The bundle's panel is a shadow-DOM element made for a mouse (44 px targets, small type). This sheet is added to its root: 64 px targets, bigger type, the side sheet narrower, and on a portrait screen the sheet
 *  sits across the TOP so the child at the bottom stays in view while it is changed. Unlayered rules beat the bundle's layered ones; !important beats the inline placement the bundle writes. */
const MAGIC_PANEL_CSS = `
.root { --size-control: 64px; --size-icon: 32px; --size-icon-large: 36px; --size-hint: 64px; --size-switch-track: 76px; --size-switch-knob: 30px; --font-size-body: 20px; --font-size-small: 18px; --font-size-title: 22px; --size-panel-width: min(420px, 40vw); --size-radius: 22px; --size-radius-small: 16px; }
.button[data-action="savePreset"] { background: var(--color-accent); color: var(--color-accent-contrast); border-color: var(--color-accent); }
.button[data-action="savePreset"].pop-on svg { animation: km-pop var(--dur-heart, 640ms) var(--ease-spring-big, ease-out); }
.button[data-action="savePreset"].nope { animation: km-nope var(--dur-shake, 640ms) ease-in-out; }
@keyframes km-pop { from { transform: scale(calc(1 - .8 * var(--mv, 1))) rotate(calc(var(--mv, 1) * -26deg)); } }
@keyframes km-nope { 0%, 100% { transform: none; } 20% { transform: translateX(calc(var(--mv, 1) * -10px)); } 40% { transform: translateX(calc(var(--mv, 1) * 9px)); } 60% { transform: translateX(calc(var(--mv, 1) * -6px)); } 80% { transform: translateX(calc(var(--mv, 1) * 3px)); } }
@media (orientation: portrait) { .panel[data-placement="sheet"] { top: 0 !important; left: 0 !important; inline-size: 100vw !important; height: 52vh !important; max-height: 52vh !important; border-radius: 0 0 22px 22px; } }`;
const SAVE_GLYPH = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.6 5.5 6 .8-4.4 4.2 1.1 6L12 17.2l-5.3 2.9 1.1-6-4.4-4.2 6-.8z"/></svg>';
/** One player's magic: the wand's state, the camera layer and the stop paths. Returns { tap, openControls, stop(why) }; the player's close, the video's end, hidden and pagehide call stop. */
function magicMode({ cam, wand, cutBtn, video, path, signal }) {
  let st = 'off', run = 0, live = null, sink = null, slot = null, handle = null, ro = null, rateT = 0, rs = magicRateState(), last = null, applied = null, saveBtn = null, vfc = 0;
  const paint = () => { const lk = magicLook(st); wand.setAttribute('aria-pressed', String(lk.pressed)); wand.dataset.state = st; cutBtn.hidden = !lk.cutVisible; };
  const seed = () => {                                      // the child's frame: bottom centre, 45 percent of the stage's height, in the camera's own aspect (again when the camera answers and when the stage turns)
    if (!live || !sink) return;
    const w = cam.clientWidth, hh = cam.clientHeight; if (!(w > 0 && hh > 0)) return;
    try { live.settings.slot(sink).patch({ frame: cutoutFrame(cutoutBox(w, hh, live.aspect), w, hh) }); } catch { /* the sink is gone: a stop is on its way */ }
  };
  // the scenes (#89): while magic runs, the latest keyframe at or before the playing time is put on the cutout, when the answer changes (timeupdate, every frame where the browser says so, and seeked, backwards too)
  const apply = (force) => {
    if (st !== 'on' || !live || !sink) return;
    const r = sceneStep(sceneRec(path).list, video.currentTime, force ? undefined : applied);
    applied = r.applied;
    if (!r.kf) return;                                      // no keyframe yet (the live settings stay as they are) or the same one as before
    const p = scenePatches(r.kf.preset);
    try { if (p.slot) live.settings.slot(sink).patch(p.slot); if (p.global) live.settings.patch(p.global); } catch (e) { console.debug('magic scene', e); }
  };
  const watch = () => apply(false);
  const frame = () => { vfc = video.requestVideoFrameCallback(frame); apply(false); };
  const onSave = (ev) => {                                  // the panel's Save preset: a keyframe at the playing time (snapped to 0.1 s), the same time replaces, then the whole list goes to the Pi
    if (st !== 'on' || !live) return;
    const kf = magicKeyframe(ev.detail), ok = magicMod.SettingsPreset.safeParse(kf.preset), rec = sceneRec(path);
    const res = ok.success ? saveKeyframe(rec.list, { t: kf.t, preset: ok.data }) : { status: 'bad' };
    if (res.status === 'added' || res.status === 'replaced') {
      const mine = { t: kf.t, preset: ok.data };
      rec.list = res.list; rec.out = saveKeyframe(rec.out, mine).list; applied = kf.t; sceneFlush(path);
      sfx('favorite-on'); if (saveBtn) burst(saveBtn, 'pop-on', 700);   // the app's own sparkle and a pop, no words
    } else { sfx('error'); if (saveBtn) burst(saveBtn, 'nope', 700); }   // a full list (64) or a look that does not parse: one shake
  };
  const arm = () => {
    window.addEventListener(MAGIC_SAVE_EVENT, onSave, { signal }); video.addEventListener('timeupdate', watch, { signal }); video.addEventListener('seeked', watch, { signal });
    if (video.requestVideoFrameCallback) vfc = video.requestVideoFrameCallback(frame);
  };
  function disarm() {
    window.removeEventListener(MAGIC_SAVE_EVENT, onSave); video.removeEventListener('timeupdate', watch); video.removeEventListener('seeked', watch);
    if (vfc && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(vfc);
    vfc = 0;
  }
  const release = () => {                                   // the one place the camera is let go: tracks stopped (the bundle's dispose), controls removed, layer hidden
    run++; clearInterval(rateT); rateT = 0; if (ro) { ro.disconnect(); ro = null; }
    disarm(); applied = null; saveBtn = null;
    const hd = handle, lv = live; handle = null; live = null; sink = null; last = null;
    try { if (hd) hd.detach(); } catch (e) { console.debug('magic detach', e); }
    try { if (lv) lv.dispose(); } catch (e) { console.debug('magic dispose', e); }
    if (slot) { slot.remove(); slot = null; }
    cam.hidden = true;
  };
  const go = (ev) => {
    const prev = st, r = magicStep(st, ev); st = r.state; paint();
    if (magicReleases(prev, st)) release();
    if (r.shake) { burst(wand, 'nope', 700); sfx('error'); }   // a refused or missing camera: the app's short shake, no words
  };
  // the performance fallback: from the live stats, the camera is asked for fewer frames when cuts run late (the segmenter cuts once per camera frame); the movie's own frame rate is never touched
  const sample = (stats, now) => {
    if (last) {
      const r = magicRateStep(rs, { frames: stats.frames - last.frames, wallMs: now - last.t, cutMs: stats.sumMs - last.sumMs });
      rs = { rate: r.rate, late: r.late };
      if (r.change && live) { const res = live.settings.patch({ camera: { frameRate: r.rate } }); console.debug('magic: cuts are late, the camera now asks for', r.rate, 'fps', res.success); }
    }
    last = { t: now, frames: stats.frames, sumMs: stats.sumMs };
  };
  const savePreset = () => {                                // the panel's Save preset: a named event with the current settings; onSave (below) stores it and gives the feedback
    if (!live || !sink) return;
    emitMagicSave(window, magicSaveDetail(video.currentTime, live.settings.slot(sink).get(), live.settings.get().segmenter));
  };
  const dress = () => {                                     // the bundle's panel: bigger targets, and our Save preset beside its Reset all
    const host = document.querySelector('cutout-controls'), root = host && host.shadowRoot; if (!root) return;
    try { const sheet = new CSSStyleSheet(); sheet.replaceSync(MAGIC_PANEL_CSS); root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]; } catch { /* no constructable sheets: the panel keeps its own size */ }
    const into = root.querySelector('.footer') || root.querySelector('.panel'); if (!into) return;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'button action'; b.dataset.action = 'savePreset';
    b.innerHTML = SAVE_GLYPH + '<span class="text">Save preset</span>'; b.addEventListener('click', savePreset); into.append(b); saveBtn = b;
  };
  async function start() {                                  // called inside the wand tap: the runtime, then the camera, then the first cut; a stop or a second tap in between voids it (run)
    const my = ++run;
    try {
      const m = await magicModule(); if (my !== run) return;
      const scenes = sceneLoad(path, m);                    // the video's saved scenes are read while the camera comes up
      slot = h('div', { class: 'pcamslot', 'data-vs': '', 'data-vs-fit': 'contain' }, h('canvas', { 'data-vs-sink': '' }));
      sink = slot.firstChild; cam.append(slot); cam.hidden = false;
      live = m.createLiveVideo({ source: 'camera', assets: m.magicAssets });
      live.register(sink);
      handle = m.attachControls(live, { slots: [slot], actions: m.persistenceActions(live).filter((a) => a.id === 'resetAll') });
      slot.tabIndex = -1; dress();                          // the layer is aria-hidden and takes no tap: the sliders button is the way in
      ro = new ResizeObserver(() => { seed(); apply(true); }); ro.observe(cam);   // a turned stage puts the child back at the default place, and then the scene's own place
      const mode = await live.whenReady();                  // the camera is asked for here (video only) and the model loads; never rejects
      if (my !== run) return;
      if (mode !== 'live') { go('fail'); return; }
      seed(); go('ready');
      rs = magicRateState(); last = null; rateT = setInterval(() => { if (live) sample(live.stats, performance.now()); }, MAGIC_RATE_WINDOW_MS);
      arm(); await scenes; if (my === run) apply(true);     // the scene for this moment goes on as soon as the list is here
    } catch (e) { console.debug('magic', e); if (my === run) go('fail'); }
  }
  const debug = { get state() { return st; }, get live() { return live; }, get rate() { return rs.rate; }, sample };
  window.__kmMagic = debug;                                 // debug state, not on screen; it lets go of this player when the player closes, so the closed player is not kept alive by it
  return {
    tap() {
      const was = st; go('tap');
      if (was === 'off') { sfx('favorite-on'); burst(wand, 'pop-on', 700); start(); } else { sfx('favorite-off'); burst(wand, 'pop-off', 700); }
    },
    openControls() { if (st === 'on' && handle && slot) handle.open(slot); },
    stop(why) { go(why); if (why === 'close' && window.__kmMagic === debug) window.__kmMagic = null; },
  };
}
document.addEventListener('visibilitychange', () => { if (document.hidden && S.player) S.player.magic.stop('hidden'); });
window.addEventListener('pagehide', () => { if (S.player) S.player.magic.stop('pagehide'); });

const backBtn = () => h('button', { class: 'round back', 'aria-label': 'Go back', onclick: goBack }, icon('back'));
function goBack() {
  S.backHint = true;
  if (S.i > 1) { history.back(); return; }          // entry 0 is the anchor (initGuard), entry 1 the page itself: below 2 there is nothing in the app to go back to
  const m = S.playing && S.media.get(parsePlayHash(location.hash));
  location.hash = m && m.rec ? `#/${m.kind}/${m.rec.id}` : '#/';
}

function heartBtn(rec, extra = '') {
  const key = favKey(kindOf(rec), rec.id);
  const label = (on) => (on ? 'Remove from favorites' : 'Add to favorites');
  const on0 = favorites().includes(key);
  const b = h('button', { class: 'heart' + (extra ? ' ' + extra : ''), type: 'button', 'data-key': key, 'aria-label': label(on0), 'aria-pressed': String(on0) }, icon('heart'));
  b.addEventListener('click', () => {
    const next = toggleFavorite(favorites(), key), on = next.includes(key);
    S.ps.set(favEntryKey(key), on ? true : null);
    for (const o of document.querySelectorAll('.heart[data-key="' + key + '"]')) { o.setAttribute('aria-pressed', String(on)); o.setAttribute('aria-label', label(on)); }   // the title's heart is the one heart of this favourite (#68)
    b.classList.remove('pop-on', 'pop-off'); burst(b, on ? 'pop-on' : 'pop-off', 700);   // the spring pop (motion.css); the sound starts with it
    sfx(on ? 'favorite-on' : 'favorite-off');
  });
  return b;
}
/** The title with the heart at its end: the last word and the button share a nowrap span, so the heart never sits alone on a line. */
function titleWithHeart(rec) {
  const words = rec.title.split(/\s+/).filter(Boolean), last = words.pop() || rec.title;
  return h('h1', {}, ...(words.length ? [words.join(' ') + ' '] : []), h('span', { class: 'nw' }, last, heartBtn(rec)));
}

// ------------------------------------------------------------------ AirPlay (v5.3, #34; v5.45, #74) --
// AirPlay on the web is WebKit's own: HTMLVideoElement.webkitShowPlaybackTargetPicker(), which must be called from inside a tap. It is ALWAYS called on the
// player's own <video>: the real, visible, full-size one in the stage (#73), the one the child watches, so the picture can be routed and a cast started from a
// card is the video the child then sees. A card's or an episode's AirPlay button opens the player on that file (at the saved place, waiting, no local sound)
// and opens the picker in the same tap; when a TV is picked the player starts it there (openPlayer). The one hidden 2 px <video> (.airv) is a PROBE only: it is
// there so WebKit reports webkitplaybacktargetavailabilitychanged before any player exists (the buttons dim when no target is around); it never gets a src,
// never plays and never casts. Where the API is missing (not WebKit) the buttons are hidden. Which receiver the child picks (a speaker or a TV) is WebKit's list;
// the page can only prefer video (x-webkit-airplay="allow", never muted by us, no audio-only attribute). A web page cannot switch on iPadOS Screen Mirroring.
const AIR = { ok: typeof HTMLVideoElement !== 'undefined' && typeof HTMLVideoElement.prototype.webkitShowPlaybackTargetPicker === 'function', avail: null, probe: null };
function paintAir() {
  for (const b of document.querySelectorAll('.air')) { b.hidden = !AIR.ok; b.disabled = AIR.avail === false; }
}
const onAirAvail = (e) => { AIR.avail = e.availability === 'available'; paintAir(); };
function airProbe() {
  if (AIR.probe) return AIR.probe;
  const v = h('video', { class: 'airv', playsinline: '', preload: 'none', 'aria-hidden': 'true', tabindex: '-1' });   // no src, ever
  v.addEventListener('webkitplaybacktargetavailabilitychanged', onAirAvail);
  document.body.append(v); AIR.probe = v; return v;
}
/** What a real device can show about the cast, kept in window.__kmAir (never on screen): is the target wireless, the picture's size (0 x 0 means no picture to route) and the presentation mode. */
function airReport(video, why) {
  window.__kmAir = { why, wireless: !!video.webkitCurrentPlaybackTargetIsWireless, videoWidth: video.videoWidth, videoHeight: video.videoHeight, presentationMode: video.webkitPresentationMode || null, paused: video.paused, readyState: video.readyState, at: Math.round(performance.now()) };
  console.debug('airplay', window.__kmAir);
}
function airplay(path) {
  if (!AIR.ok) return;
  const open = !!(S.player && S.player.path === path);
  if (!open) { location.hash = playHash(path) + '?resume=1&autoplay=0'; route(); }   // the player opens synchronously inside this tap, as every play link does; it waits, so nothing plays here while the child picks
  else sfx('tap-poster');
  const v = S.player && S.player.path === path ? S.player.video : null;
  if (!v) return;
  try { v.webkitShowPlaybackTargetPicker(); } catch (e) { console.debug('airplay picker', e); }   // inside the tap, no await before it; the video exists, its file may still be loading
}
function airplayBtn(path, cls, label) {
  const b = h('button', { type: 'button', class: 'air ' + cls, 'data-path': path, 'aria-label': 'Show on a TV with AirPlay', hidden: !AIR.ok },
    icon('airplayaudio'), label ? h('span', { class: 'bl' }, label) : null);
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); airplay(b.dataset.path); });
  return b;
}

// ------------------------------------------------------------ resume (the big PLAY) --
const epLabel = (rec, path) => {                           // 'S01E04 - On Leather Wings'
  for (const se of rec.seasons) for (const ep of se.episodes) if (ep.path === path) return [epCode(se.number, ep), ep.title].filter(Boolean).join(' - ');
  return '';
};
/** The big PLAY for a show with an unfinished file. Returns { nodes, shown }. */
function resumeNodes(rec) {
  const state = S.ps.state();
  if (!unfinishedPaths(rec, state).length) return { nodes: [], shown: false };
  const tg = resumeTarget('show', rec, state);
  const sub = `${epLabel(rec, tg.path)} - ${clock(tg.t)} in`;
  const big = h('a', { class: 'resume', href: playHash(tg.path) + '?resume=1', draggable: 'false', 'aria-label': `Play, ${sub}` },
    icon('play'), h('span', { class: 'rtext' }, h('b', {}, 'PLAY'), h('span', { class: 'rsub' }, sub)));
  return { nodes: [big], shown: true };
}

// ------------------------------------------------------------------ movie --
function openMovie(rec) {
  const page = $('#movie');
  const [f0, ...more] = rec.files;
  // One row, always: [Play (grows) | Restart | Apple TV | AirPlay] (#36, #109). The nodes are built once; a paint only changes attributes and, when the state changes, the
  // Play label, so a sync never re-inserts a node (and never restarts an entrance). Restart keeps its slot when there is nothing to restart (dimmed, no href).
  // The Apple TV button opens its popup from itself (never the player) and sends the file Play would play, from this page's saved place for it.
  const play = h('a', { class: 'mplay', draggable: 'false' });
  const restart = h('a', { class: 'restart', draggable: 'false', 'aria-disabled': 'true', tabindex: '-1' }, icon('restart'), h('span', { class: 'bl' }, 'Restart'));
  const air = airplayBtn(f0.path, 'airbtn');   // #109: icon only, like the Apple TV button before it: four buttons and a labelled pair would leave Play no room
  let curPath = f0.path;
  const tvb = atvPageBtn(() => curPath, 'tvrow');
  const actions = h('div', { class: 'actions mrow' }, play, restart, tvb, air);
  let shown = null;
  const paint = () => {
    const state = S.ps.state();
    const tg = unfinishedPaths(rec, state).length ? resumeTarget('movie', rec, state) : null;
    const key = tg ? 'r' + tg.path + '|' + clock(tg.t) : 'p';
    air.dataset.path = curPath = tg ? tg.path : f0.path;
    if (key === shown) return;
    shown = key;
    play.href = playHash(tg ? tg.path : f0.path) + '?resume=1';
    play.setAttribute('aria-label', tg ? `Play, Continue at ${clock(tg.t)}` : 'Play');
    play.replaceChildren(icon('play'), h('span', { class: 'rtext' }, h('b', {}, tg ? 'PLAY' : 'Play'), tg ? h('span', { class: 'rsub' }, `Continue at ${clock(tg.t)}`) : null));
    if (tg) { restart.href = playHash(tg.path); restart.removeAttribute('aria-disabled'); restart.removeAttribute('tabindex'); restart.setAttribute('aria-label', 'Restart from the beginning'); }
    else { restart.removeAttribute('href'); restart.setAttribute('aria-disabled', 'true'); restart.tabIndex = -1; restart.setAttribute('aria-label', 'Restart, nothing to restart yet'); }
  };
  // .moviehead and .movieinfo are display: contents in portrait (the page is the single stacked column it always was); in landscape
  // .moviehead is the same two-column grid as the show page's head: poster left, this column right.
  page.replaceChildren(backBtn(), h('div', { class: 'moviehead' }, hero(rec), h('div', { class: 'movieinfo' }, ...[titleWithHeart(rec),
    movieFacts([rec.year, runtime(f0.durationMin), rec.rating], chips(rec)),
    actions,
    more.length ? h('div', { class: 'alts' }, ...more.map((f) => h('div', { class: 'altrow' },      // one compact row each: the file's name, then its button; only this list scrolls, never the page (#75)
      h('p', { class: 'fname' }, f.path.split('/').pop().replace(/\.[^.]+$/, '')),
      h('a', { class: 'alt', href: playHash(f.path) + '?resume=1' }, icon('play'), 'Play this one')))) : null].filter(Boolean))));
  paint(); S.paintDetail = paint;
}

// ------------------------------------------------------------------- show --
// One full episode list. The season buttons are multi-select filters (none active = every season), the sort row
// orders what is left (filter first, then sort). The tiles are built once per show and only re-ordered.
function openShow(rec, firstSeason) {
  const page = $('#show');
  const list = h('ul', { class: 'tiles' });
  const n = rec.seasons.length;
  const eps = allEpisodes(rec).length;
  let active = firstSeason != null ? new Set([firstSeason]) : new Set();
  let sort = sortOf('show', SHOW_SORTS, defaultSort('order'));
  const tiles = new Map();                                   // episode path -> <li>
  const resumeBox = h('div', { class: 'resumebox' });
  // Random (#67): a dice button next to the big PLAY. Its pool is the episodes the page lists right now (the seasons switched on; none on = the whole show; the sort changes nothing),
  // picked with pickRandomEpisode and the per-show last-pick memory, played in the browser from 0 by the same call the recents' Random uses.
  const rnd = h('a', { class: 'restart rnd', role: 'button', draggable: 'false' }, icon('dice'), h('span', { class: 'bl' }, 'Random'));
  const paintRandom = () => {
    const pool = randomPool(rec, active), label = randomLabel(rec, active);
    rnd.setAttribute('aria-label', label); rnd.title = label;
    if (pool.length) { rnd.href = '#'; rnd.removeAttribute('aria-disabled'); rnd.removeAttribute('tabindex'); }
    else { rnd.removeAttribute('href'); rnd.setAttribute('aria-disabled', 'true'); rnd.tabIndex = -1; }
  };
  rnd.addEventListener('click', (e) => {
    e.preventDefault();
    const ep = pickRandomEpisode(rec, lastPicks()[rec.id], Math.random, active); if (!ep) return;
    store.set(pkey(S.ps.id, 'lastpick'), { ...lastPicks(), [rec.id]: ep.path });     // the next roll never repeats this one
    sfx('menu-choose');                                                              // the sound the recents' Random already makes
    location.hash = playHash(ep.path); route();                                      // from 0, in the browser, at once
  });
  const srow = h('div', { class: 'mrow srow' }, resumeBox, rnd);
  for (const r of episodeRows(rec)) tiles.set(r.ep.path, buildTile(rec, r));

  const pills = h('div', { class: 'pills', role: 'group', 'aria-label': 'Seasons: tap to show only these' });
  // The season buttons are built once; a redraw only changes aria-pressed (so only the button that just turned on pops) and shows or hides Show all.
  const all = h('button', { class: 'pill clear', hidden: true, onclick: () => { sfx('sort-change'); active = new Set(); redraw(); } }, 'Show all');
  const seasonBtns = rec.seasons.map((s, i) => h('button', {
    class: 'pill', 'aria-label': s.name, 'aria-pressed': 'false',
    onclick: () => { sfx('sort-change'); active = toggleSeason(active, i); redraw(); },
  }, s.number === 0 ? '\u2605' : s.number != null ? String(s.number) : s.name));
  pills.append(...seasonBtns, all);
  const sorts = sortControl(SHOW_SORTS, sort, (next) => { sort = next; saveSort('show', sort); redraw(); }, 'inline');
  // An episode tile enters (rises in) only when it is newly put in the list, at most 12 at a time; a tile that stays, even in a new place, does not replay it.
  list.addEventListener('animationend', (e) => { if (e.animationName === 'ep-in' && e.target.classList) e.target.classList.remove('enter'); });
  function redraw() {
    seasonBtns.forEach((b, i) => { const on = String(active.has(i)); if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on); });
    all.hidden = !active.size;
    paintRandom();
    sorts.paint(sort);
    const present = new Set(list.children);
    let entering = 0;
    setChildren(list, showEpisodes(rec, active, sort).map((r) => {
      const li = tiles.get(r.ep.path);
      if (!present.has(li) && entering < 12) { li.style.setProperty('--i', entering++); li.classList.add('enter'); } else li.classList.remove('enter');
      return li;
    }));
  }
  page.replaceChildren(backBtn(),
    h('div', { class: 'showhead' }, hero(rec),
      h('div', { class: 'showinfo' }, titleWithHeart(rec),      // #81: one column, top to bottom: title, facts, the Resume | Random row, then the controls row (seasons left, sort right) pinned to the poster's bottom edge
        h('p', { class: 'meta' }, factNodes([...scoreParts(rec.score, rec.rt), `${n} ${n === 1 ? 'season' : 'seasons'}`, `${eps} ${eps === 1 ? 'episode' : 'episodes'}`])),   // #76: score and Rotten Tomatoes lead the line as plain text, no pills
        srow, h('div', { class: 'ctrl' }, pills, sorts))),
    list);
  const paintResume = () => {                                // the big PLAY only while some episode is unfinished; 'Continue' on those tiles
    const r = resumeNodes(rec);
    resumeBox.replaceChildren(...r.nodes); resumeBox.hidden = !r.shown;
    const st = S.ps.state();
    for (const [path, li] of tiles) li.classList.toggle('unfinished', fileProgress(st, path).status === 'unfinished');
  };
  paintResume(); S.paintDetail = paintResume;
  redraw();
}

function buildTile(rec, { ep, season }) {
  const p = played();
  const pic = stillOf(rec, ep);                              // its own still, else the show's poster, always cropped to 16:9
  const code = epCode(season, ep);
  const title = code ? `${ep.title} (${code})` : ep.title;
  const li = h('li', { class: 'ep', 'data-path': ep.path });
  li.append(h('a', { class: 'eplink', href: playHash(ep.path) + '?resume=1', draggable: 'false' },
    h('div', { class: ep.still ? 'shot still' : 'shot', style: rec.color ? `--c:${rec.color}` : null },
      pic ? h('img', { src: art(pic), alt: '', draggable: 'false', decoding: 'async', loading: 'lazy' }) : null,
      h('span', { class: 'playicon', 'aria-hidden': 'true' }, icon('play')),
      p[ep.path] ? h('span', { class: 'seen-mark', 'aria-label': 'Watched' }, '✓') : null),
    h('div', { class: 'eptext' }, h('b', { class: 'eptitle' }, title),
      metaSpans([...scoreParts(ep.score), runtime(ep.durationMin), ep.year || rec.year, rec.rating]),   // #76: the score is plain text at the start of the facts line, no pill
      h('span', { class: 'contlabel' }, 'Continue'))),
    h('div', { class: 'epacts' }, atvPageBtn(() => ep.path, 'eptv'), airplayBtn(ep.path, 'epair')));   // beside the link, not inside it: a tap here never plays. Apple TV (#109) before AirPlay, as on the movie row. No heart here: favourites are the show's (and the movie's), so the only heart is the one at the end of the title (#68)
  return li;
}

// ------------------------------------------------------------------ recents strip --
// Between the sort control (left) and the search button (right): one row of mini tiles, the newest play of each title,
// newest on the left, exactly as tall as the sort control. It never scrolls and is never clipped: only the tiles that fit
// whole are drawn (stripFit), re-measured when the sort control changes size or the screen rotates; none fits, none drawn.
// Tap opens the title (a show scrolls to the episode that was played); hold 450 ms plays (a movie from the start, a show a
// random other episode). The press itself is a pure reducer (pressReducer); this part only draws and listens.
const imageOf = (rec) => rec.poster || null;      // the vertical poster thumbnail (300 px), never an episode still or the hi-res art (#30)
function stripGeometry() {
  const sort = document.querySelector('#sortHost .sortseg'), bar = $('#finder');
  if (!sort || !bar || bar.dataset.open === 'true') return null;
  const sr = sort.getBoundingClientRect(), br = bar.getBoundingClientRect();
  if (!sr.width || !br.width) return null;
  return { ...notchGeometry(sr, br), sr, br, vw: document.documentElement.clientWidth };   // the notch between the sort control and the search button, and the fallback row
}
/** The file a strip tile stands for: the episode that was played, or the movie's file. */
const tilePath = (row, rec) => (row.kind === 'movie' ? (S.media.get(row.p) ? row.p : rec.files[0].path) : row.p);
function miniTile(row, rec, h0, idx = -1) {
  const pic = imageOf(rec);
  const w = tileWidth(row.kind, h0);
  const href = `#/${row.kind}/${rec.id}`;                    // a show page opens at its top: poster, title, the big PLAY, the season buttons
  const path = tilePath(row, rec), pr = path ? progressOf(path) : { frac: 0 };
  const a = h('a', { class: 'mini ' + row.kind + (isLatestTile(idx) ? ' latest' : ''), href, draggable: 'false', 'aria-label': tileLabel(row.kind, rec.title), style: `width:${w}px;height:${h0}px;--pc:${rec.color || DEFAULT_C}` },
    pic ? h('img', { src: art(pic), alt: '', draggable: 'false', decoding: 'async' }) : h('span', { class: 'ministub', 'aria-hidden': 'true' }),
    pr.frac > 0 ? h('span', { class: 'mbar', 'aria-hidden': 'true', style: `--p:${pr.frac}` }) : null);       // the playback bar: only here
  attachPress(a, row, rec);
  return a;
}
let stripSig = '';
/** #53: the gold glow of the newest tile, in gap mode, is a sibling of the notch (#nglow, above the top strip) and not a child: the notch is one clip-path shape and would cut it. It is laid out by the same
 *  flex rules as the notch (the same box, padding, gap and custom properties: a spacer <b> for the Play button, then the <i> that is the tile's size), so it sits on the tile to the sub-pixel, and the notch's own
 *  slide animates it about the same origin. CSS mirrors the tiles' drop-in, the hold and the pop onto it, so no script runs while it moves. Row mode: the tile's own shadow, no overlay. */
function placeGlow(css, tileW) {
  const glow = $('#nglow');
  if (!glow) return;
  glow.dataset.on = css ? 'true' : 'false';
  if (css) glow.style.cssText = `${css}--tw:${tileW}px;`;
}
function renderStrip() {
  const box = $('#strip');
  if (!box || !S.ps || !S.lib) return;
  const g = stripGeometry();
  if (!g) return;                                           // the search bar is open or the controls are not laid out yet
  const rows = stripRows(S.ps.state(), (k) => S.byKey.has(k));
  const wants = notchShouldShow(rows.length), step = notchStep(!!S.notchShown, wants, document.body.dataset.view === 'home');
  S.notchShown = step.shown;
  document.body.dataset.notch = wants ? 'on' : 'off';        // the page's top padding and the top band follow this (css)
  if (!wants) {                                              // no recents: no notch at all, no body, no arcs (#44). Leaving Home's notch only when the recents vanish while it is showing: it slides out.
    stripSig = '';
    if (step.event === 'exit') { box.classList.remove('arrive'); box.classList.add('leaving'); waitMotion(650, () => { if (!S.notchShown) box.dataset.empty = 'true'; }, box); }
    else if (!box.classList.contains('leaving')) box.dataset.empty = 'true';
    return;
  }
  if (box.dataset.empty === 'true') { box.dataset.empty = 'false'; stripSig = ''; }
  box.classList.remove('leaving');
  const mode = notchMode(g.tileH, g.gapRoom), th = mode === 'gap' ? g.tileH : g.rowTileH;
  const n = stripFit(rows.map((r) => r.kind), th, mode === 'gap' ? g.gapRoom : g.rowRoom);
  const shown = rows.slice(0, n);
  const fr = shown.map((r) => { const rec = S.byKey.get(r.kind + ':' + r.id), pa = tilePath(r, rec); return pa ? progressOf(pa).frac : 0; });
  const sig = [mode, Math.round(g.left), Math.round(g.width), Math.round(g.height), Math.round(th), Math.round(g.rowWidth), g.vw, Math.round(g.sr.right), Math.round(g.br.left), ...shown.map((r, i) => `${r.kind}:${r.id}:${r.p || ''}:${fr[i].toFixed(3)}`)].join('|');
  if (sig === stripSig) { if (step.event === 'enter') arriveStrip(); return; }   // nothing changed: no DOM work, so a resize that changes nothing cannot flash
  stripSig = sig;
  document.body.dataset.strip = mode;
  box.dataset.mode = mode; box.dataset.count = String(n);
  let gapCss = '';
  if (mode === 'gap') {                                      // the notch: one black shape, band along the top plus the body between the buttons (notchPath), full width so the band reaches both screen edges
    const np = notchPath(g.vw, g.sr, g.br, g.height), hh = Math.round(g.height);
    const pl = playLayout(0);                                // #47: the Play triangle sits NOTCH_PLAY_WALL from the wall, the first recent NOTCH_PLAY_TILE from the triangle (margins on the button; the row's padding starts at the wall)
    gapCss = `left:0;top:0;width:${g.vw}px;height:${hh}px;gap:${STRIP_GAP}px;padding:0 ${Math.round(g.vw - np.x2 + NOTCH_PAD)}px ${g.padBottom}px ${Math.round(np.x1)}px;--th:${th}px;--play-ml:${pl.ml}px;--play-mr:${pl.mr}px;--play-dy:${g.playDy}px;`;
    box.style.cssText = gapCss + `clip-path:path('${np.d}')`;
    box.style.setProperty('-webkit-clip-path', box.style.clipPath);
  } else {                                                   // phone portrait: a full-width black row under the controls, which scrolls away with the page
    const pl = playLayout(ROW_PAD);
    box.style.cssText = `height:${Math.round(th + 2 * NOTCH_BELOW)}px;gap:${STRIP_GAP}px;--th:${th}px;--play-ml:${pl.ml}px;--play-mr:${pl.mr}px`;
  }
  const first = shown[0], rec0 = first && S.byKey.get(first.kind + ':' + first.id);
  const play = first
    ? h('button', { type: 'button', class: 'stplay', 'aria-label': `Play ${rec0.title}, ${menuHint('play', first, rec0)}`, onclick: () => menuAction('play', first, rec0) }, icon('play'))
    : h('button', { type: 'button', class: 'stplay', disabled: true, 'aria-label': 'Play, nothing played yet' }, icon('play'));     // nothing to resume yet: the button stays, dimmed
  play.style.setProperty('--i', 0);
  const tiles = shown.map((r, k) => { const t = miniTile(r, S.byKey.get(r.kind + ':' + r.id), th, k); t.style.setProperty('--i', k + 1); return t; });
  box.replaceChildren(play, ...tiles);
  placeGlow(mode === 'gap' && tiles[0] ? gapCss : '', tileWidth('movie', th));
  if (step.event === 'enter') arriveStrip();                 // the notch drops in when it first shows on Home (first video exited, or recents there at load); later redraws, returns and resizes never do
}
/** The notch tiles drop in. Called on the first draw and when a route returns to Home, never on resize (the tiles are rebuilt then, which would replay it). */
function arriveStrip() {
  const box = $('#strip'); if (!box) return;
  box.classList.remove('leaving');
  if (calmOn) return;                                             // a refresh: the notch is there, drawn, without the drop
  burst(box, 'arrive', 1900);   // 1900: the notch (1100) plus the last tile (34% + 5 staggers) and the progress wipe (200 ms delay + 700 ms) are done by then, at x --spd
}

// ---- the long-press menu: Play / Restart / Random
const MENU_ICON = { play: 'play', restart: 'restart', random: 'dice' };
let menu = null;
let swallowUntil = 0;   // the page is live the moment the menu's scrim is pressed (the menu closes on pointerdown); the click of that same tap must not reach what lies under it
function closeTileMenu(refocus = true, picked = null) {
  if (!menu) return;
  const { el, scrim, tile } = menu; menu = null;
  scrim.remove(); document.body.classList.remove('menu-open');     // the page is live at once; the card shrinks away over 240 ms (x --spd), then goes
  if (picked) picked.classList.add('picked');
  el.classList.add('closing'); waitMotion(240, () => el.remove(), el);
  if (refocus && tile.isConnected) tile.focus({ preventScroll: true });
}
/** What each row does. Play = the resume target; Restart = the same file from 0; Random = another episode from 0. */
function menuAction(opt, row, rec) {
  const state = S.ps.state();
  let hash;
  if (opt === 'play') hash = playHash(resumeTarget(row.kind, rec, state).path) + '?resume=1';
  else if (opt === 'restart') hash = playHash(tilePath(row, rec) || resumeTarget(row.kind, rec, state).path);
  else { const ep = pickRandomEpisode(rec, row.p, Math.random); if (!ep) return; hash = playHash(ep.path); }
  location.hash = hash; route();                            // the same call a play link makes, so the player opens at once
}
function menuHint(opt, row, rec) {
  if (opt === 'play') {
    const tg = resumeTarget(row.kind, rec, S.ps.state());
    return tg.mode === 'resume' ? `continue at ${clock(tg.t)}` : tg.mode === 'next' ? 'the next one' : 'from the start';
  }
  return opt === 'restart' ? 'from the start' : 'pick another episode';
}
function openTileMenu(tile, row, rec, opener = {}) {
  closeTileMenu(false); closeMenus();
  const scrim = h('div', { class: 'tscrim' });
  const el = h('div', { class: 'tmenu', role: 'menu', 'aria-label': rec.title, style: 'visibility:hidden' },
    ...menuOptions(row.kind).map((opt) => h('button', { type: 'button', role: 'menuitem', class: 'tmitem', 'data-opt': opt,
      'aria-label': `${MENU_LABEL[opt]}, ${menuHint(opt, row, rec)}`,
      onclick: (ev) => { sfx('menu-choose'); closeTileMenu(false, ev.currentTarget); menuAction(opt, row, rec); } }, icon(MENU_ICON[opt]), h('span', {}, MENU_LABEL[opt]))));
  document.body.append(scrim, el); document.body.classList.add('menu-open');
  const r = tile.getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = innerHeight;
  const sortR = document.querySelector('#sortHost .sortseg'), findR = $('#finder');
  const edge = Math.max(4, sortR ? sortR.getBoundingClientRect().left : 4, findR ? vw - findR.getBoundingClientRect().right : 4);   // 4 px plus the notch, as the controls
  const pos = menuPosition(r, el.offsetWidth, el.offsetHeight, vw, vh, edge);
  el.style.cssText = `top:${pos.top}px;left:${pos.left}px;transform-origin:${Math.round(r.left + r.width / 2 - pos.left)}px ${pos.flipped ? '100%' : '0'}`;
  menu = { el, scrim, tile, at: performance.now(), pointerId: opener.pointerId, scrollY: scrollY };
  const stop = (e) => {                                       // every dismissal goes through shouldCloseMenu (lib.js): guard window, opener finger, real scroll
    if (!menu || menu.el !== el || !shouldCloseMenu({ openedAt: menu.at, pointerId: menu.pointerId, scrollY: menu.scrollY }, { type: e.type, t: performance.now(), pointerId: e.pointerId, scrollY })) return;
    e.preventDefault(); sfx('tap-poster'); closeTileMenu();
    if (e.type === 'pointerdown') swallowUntil = performance.now() + 400;
  };
  scrim.addEventListener('pointerdown', stop);                // a tap outside closes it
  scrim.addEventListener('touchmove', stop, { passive: false }); scrim.addEventListener('wheel', stop, { passive: false });   // a scroll attempt closes it
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeTileMenu(); return; }
    const items = [...el.querySelectorAll('.tmitem')], i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  requestAnimationFrame(() => {
    el.style.visibility = ''; el.classList.add('open'); sfx('long-press-menu-open');
    requestAnimationFrame(() => {                             // the card must be what is on top at its own centre; if anything covers it, re-append it last
      if (!menu || menu.el !== el) return;
      const b = el.getBoundingClientRect(), top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      if (!top || !el.contains(top)) document.body.append(scrim, el);
    });
  });
  el.querySelector('.tmitem').focus({ preventScroll: true });
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTileMenu(); });
addEventListener('scroll', () => {                            // closes only on a real scroll of the page, never inside the guard window
  if (menu && shouldCloseMenu({ openedAt: menu.at, pointerId: null, scrollY: menu.scrollY }, { type: 'scroll', t: performance.now(), scrollY })) closeTileMenu(false);
}, { passive: true });
addEventListener('pagehide', () => { if (S.flushPos) S.flushPos(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && S.flushPos) S.flushPos(); });

function attachPress(tile, row, rec) {
  let st = { phase: 'idle' }, timer = null, snd = null;
  const clear = () => { clearTimeout(timer); clearTimeout(snd); timer = null; snd = null; tile.classList.remove('holding'); };
  const swallow = () => { tile.dataset.swallow = '1'; setTimeout(() => { delete tile.dataset.swallow; }, 500); };
  const dispatch = (ev) => {
    const r = pressReducer(st, ev); st = r.state;
    switch (r.effect) {
      case 'start': tile.parentNode && tile.parentNode.classList.remove('arrive'); tile.classList.add('holding'); timer = setTimeout(() => dispatch({ type: 'timer', t: performance.now() }), LONGPRESS_MS);   // the hold stays 450 ms at any speed
        snd = setTimeout(() => sfx('long-press-start'), 200); break;   // with the shake, which starts 200 ms in (not scaled: it is the hold's own feedback)
      case 'fire': case 'fire-swallow':
        clear(); burst(tile, 'fired', 480);
        if (r.effect === 'fire-swallow') swallow();
        openTileMenu(tile, row, rec, { pointerId: lastId }); break;
      case 'swallow': clear(); swallow(); break;
      case 'tap': clear(); sfx('recents-tap'); break;
      case 'abort': clear(); break;
      default: break;
    }
  };
  let lastId = null;
  const optionAt = (e) => { const el = menu && document.elementFromPoint(e.clientX, e.clientY); return el && el.closest ? el.closest('.tmitem') : null; };
  tile.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { tile.setPointerCapture(e.pointerId); } catch { /* not capturable: moves still arrive on the tile */ }
    lastId = e.pointerId;
    dispatch({ type: 'down', x: e.clientX, y: e.clientY, t: performance.now() });
  });
  tile.addEventListener('pointermove', (e) => {
    dispatch({ type: 'move', x: e.clientX, y: e.clientY });
    if (menu && menu.tile === tile) { const o = optionAt(e); for (const b of menu.el.children) b.classList.toggle('hot', b === o); }   // press, hold, slide: the option under the finger lights
  });
  tile.addEventListener('pointerup', (e) => {
    const o = menu && menu.tile === tile ? optionAt(e) : null;
    dispatch({ type: 'up', t: performance.now() });
    if (o) o.click();                                         // lifting over an option chooses it; lifting elsewhere leaves the menu open
  });
  tile.addEventListener('pointercancel', () => dispatch({ type: 'cancel' }));
  tile.addEventListener('click', (e) => { if (tile.dataset.swallow) { e.preventDefault(); e.stopPropagation(); delete tile.dataset.swallow; } });
  tile.addEventListener('contextmenu', (e) => e.preventDefault());
  tile.addEventListener('dragstart', (e) => e.preventDefault());
  tile.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); openTileMenu(tile, row, rec); } });   // the hold for keyboard and VoiceOver
}
function initStrip() {
  const re = () => renderStrip();
  new ResizeObserver(re).observe($('#sortHost'));
  addEventListener('resize', re); addEventListener('orientationchange', re);
  renderStrip();
}

// ----------------------------------------------------------------- spoken prompt --
// Siri voice Nora saying "What do you want to watch?" (web/audio/search-prompt.m4a, rendered once by tools/make-prompt-audio-siri.sh).
// One persistent <audio>, created lazily inside the first tap that opens the search (iOS only starts sound inside a gesture),
// then reused: a second tap restarts it, so two plays never overlap. A failure (blocked, missing file) is swallowed.
let promptAudio = null;
const voiceOn = () => voicePromptOn(S.ps && S.ps.get(UI_KEY));
function playPrompt() {                                   // call synchronously from the tap handler
  if (!shouldPlayPrompt({ ui: S.ps && S.ps.get(UI_KEY), text: '' })) return;
  try {
    if (!promptAudio) {
      promptAudio = document.createElement('audio');
      promptAudio.id = 'promptAudio'; promptAudio.preload = 'auto'; promptAudio.hidden = true;
      promptAudio.src = 'audio/search-prompt.m4a';
      document.body.append(promptAudio);
    }
    try { promptAudio.currentTime = 0; } catch { /* metadata not loaded yet: it starts at 0 anyway */ }
    const p = promptAudio.play();
    if (p && p.catch) p.catch((e) => console.debug('spoken prompt not played:', e && e.name));
  } catch (e) { console.debug('spoken prompt failed:', e && e.name); }
}
function stopPrompt() {
  if (!promptAudio) return;
  try { promptAudio.pause(); promptAudio.currentTime = 0; } catch { /* nothing to stop */ }
}
// ----------------------------------------------------------------- search --
// One fixed element (#finder). Closed it is the round corner button; open, CSS grows it leftward to the full width
// (the magnifier is its first child, so it rides the left edge). Results are rows: poster, title, type and year.
let closeSearch = () => {};

/** One result row: the whole row is the link. Kept per title: a row that stays in the list from one key to the next is the same node, so its picture does not fade in again. */
const hitRows = new Map();
const snoneRow = h('li', { class: 'snone' }, 'Hmm, nothing found. Try another name!');   // one node: a second miss while it is showing does not shake it again
function hitRow(rec) {
  const key = kindOf(rec) + ':' + rec.id;
  if (!hitRows.has(key)) hitRows.set(key, buildHitRow(rec));
  return hitRows.get(key);
}
function buildHitRow(rec) {
  const thumb = h('span', { class: 'thumb', style: rec.color ? `--pc:${rec.color}` : null });
  if (rec.poster) {
    const img = h('img', { src: art(rec.poster), alt: '', decoding: 'async', draggable: 'false', loading: 'lazy' });
    img.addEventListener('load', () => img.classList.add('in'));
    img.addEventListener('error', () => img.remove());
    thumb.append(img);
  }
  return h('li', {}, h('a', { class: 'hit', href: `#/${kindOf(rec)}/${rec.id}` }, thumb,
    h('span', { class: 'htext' }, h('b', { class: 'ht' }, rec.title),
      h('span', { class: 'hm' }, hitMeta(rec), ...chips(rec).slice(0, 1)))));
}

function initSearch() {
  const bar = $('#finder'), btn = $('#searchBtn'), q = $('#q'), out = $('#found'), res = $('#sresults'), x = $('#sx');
  const inner = [q, x];
  let nothing = false;
  const isOpen = () => bar.dataset.open === 'true';
  const results = () => {
    const text = q.value.trim(), hits = searchHits(S.items, text), had = out.children.length;
    out.classList.toggle('fresh', !had && hits.length > 0);          // the rows bounce in only when the list goes from empty to filled, not on every key
    const none = !!text && !hits.length; if (none && !nothing) sfx('error'); nothing = none;
    setChildren(out, hits.length ? hits.map(hitRow) : text ? [snoneRow] : []);
    res.hidden = !isOpen() || !out.children.length;
    res.scrollTop = 0;
    if (q.value !== '') stopPrompt();                           // typing ends the spoken hint
  };
  const open = () => {
    if (isOpen()) return;
    closeMenus();
    q.value = ''; out.replaceChildren(); res.hidden = true; nothing = false;
    sfx('search-open'); playPrompt();                                   // inside the tap, before anything else can await
    for (const el of inner) el.inert = false;       // before focus(): an inert box cannot take focus, and iOS wants it inside the tap
    bar.dataset.open = 'true'; document.body.dataset.search = 'open';
    syncDock();                                      // search is modal: the footer under the blur takes no tap and no focus
    btn.setAttribute('aria-expanded', 'true');
    q.focus({ preventScroll: true });
  };
  closeSearch = () => {
    if (!isOpen()) return;
    sfx('search-close'); stopPrompt();
    bar.dataset.open = 'false'; delete document.body.dataset.search; syncDock();
    btn.setAttribute('aria-expanded', 'false');
    q.blur(); q.value = ''; out.replaceChildren(); res.hidden = true;
    for (const el of inner) el.inert = true;
  };

  btn.addEventListener('click', () => { if (!isOpen()) open(); else { if (q.value === '') playPrompt(); q.focus({ preventScroll: true }); } });   // a second tap restarts the hint
  x.addEventListener('click', () => closeSearch());
  x.addEventListener('pointerdown', (e) => e.preventDefault());   // keep the keyboard up
  $('#sscrim').addEventListener('click', () => closeSearch());
  bar.addEventListener('submit', (e) => { e.preventDefault(); q.blur(); });
  res.addEventListener('click', (e) => { if (e.target.closest('a')) closeSearch(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSearch(); });
  q.addEventListener('input', () => { results(); sfx('search-key'); });
}

// ------------------------------------------------------------ grown-ups sheet (#40) --
// Reached only by the url hash #grownups (typed or bookmarked): no button shows it, so a child cannot find it. A plain modal over a blur layer with
// big controls for what the two removed switches did: sound (loud, quiet, off) and the spoken prompt (on, off); the wobble control is built for
// #38 and disabled until motion sensors can work (they need https). It also shows the build id and the device name the state service gave this device.
const BUILD = (new URL(import.meta.url).searchParams.get('b')) || '';
// ------------------------------------------------------------------ wobble: tilt and shake (#38, v5.19) --
// The posters lean as the iPad tips and a shake plays a surprise. A grown-up turns it on in the Grown-ups sheet (Off / Tilt / Tilt and shake); it is off until then, and it needs a secure page
// (https or localhost) and, on iOS, a permission the grown-up grants from a tap in that sheet. Every decision is a pure function in lib.js (tiltStep, tiltAllowed, shakeStep, shakeAllowed,
// shakeTarget); this block only listens and writes. NOTHING a sensor reports is logged, stored, sent or kept beyond the two small state objects below, which are replaced on every sample.
const W = { mode: 0, on: false, tilt: tiltState(), shake: shakeState(), beta: null, gamma: null, mag: 0, raf: 0, asked: false, dbg: null, lastFire: null, motionOn: false, lastWx: null, lastWy: null, mv: 1 };
const wobbleCapable = () => motionCapable({ isSecureContext: typeof isSecureContext !== 'undefined' && isSecureContext, hasOrientation: 'DeviceOrientationEvent' in window, hasMotion: 'DeviceMotionEvent' in window });
const mvNow = () => { const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mv')); return Number.isFinite(v) ? v : 1; };
const wobbleCtx = () => ({ mode: W.mode, mv: W.mv, hidden: document.hidden, playing: !!S.playing, searchOpen: document.body.dataset.search === 'open',
  menuOpen: openMenus.size > 0 || document.body.classList.contains('menu-open'), sheetOpen: !!$('#gu'), sinceTouchMs: performance.now() - S.lastTouch });
/** The iOS permission: from a tap, both sensors, resolves true when both are granted (or there is nothing to ask). */
function requestMotionPermission() {
  const asks = [window.DeviceOrientationEvent, window.DeviceMotionEvent].filter(needsMotionPermission).map((C) => C.requestPermission());
  return Promise.all(asks).then((r) => r.every((x) => x === 'granted'), () => false);
}
function chooseWobble(i) {
  const ui = () => S.ps && S.ps.get(UI_KEY), note = (t) => { const n = $('#wobnote'); if (n) n.textContent = t; };
  if (i === 0) { S.ps.set(UI_KEY, withWobble(ui(), 0)); applyWobble(); return null; }
  if (!wobbleCapable()) { note('Wobble needs https (open https://kidsmedia.local).'); return null; }
  return requestMotionPermission().then((ok) => {                 // asked inside the tap that chose it
    if (!ok) { S.ps.set(UI_KEY, withWobble(ui(), 0)); note('The iPad said no. Allow it in Settings, Safari, Motion and Orientation Access.'); applyWobble(); return; }
    W.asked = true; S.ps.set(UI_KEY, withWobble(ui(), i)); note(i === 2 ? 'On: tilt and shake.' : 'On: tilt.'); applyWobble();
  });
}
const onOrient = (e) => { W.beta = e.beta; W.gamma = e.gamma; if (!W.raf) W.raf = requestAnimationFrame(tiltFrame); };
const onMotion = (e) => {
  W.mag = shakeMagnitude(e.acceleration, e.accelerationIncludingGravity);
  if (W.mode !== 2) return;
  const r = shakeStep(W.shake, W.mag, performance.now()); W.shake = r.state;
  if (r.fire && shakeAllowed(wobbleCtx())) doShake();
};
const onTouchStamp = () => { S.lastTouch = performance.now(); };
/** One animation frame of the lean: the only loop. It stops when the lean is not allowed (hidden, playing, search, a menu or the sheet open, reduced motion) and the next reading restarts it. */
function tiltFrame() {
  W.raf = 0;
  const grid = $('#grid'); if (!grid) return;
  if (!tiltAllowed(wobbleCtx()) || W.beta == null) { grid.style.removeProperty('--wx'); grid.style.removeProperty('--wy'); W.lastWx = W.lastWy = null; W.tilt = tiltState(); paintWobbleDbg(); return; }
  const angle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  W.tilt = tiltStep(W.tilt, W.beta, W.gamma, angle);
  const x = W.tilt.x.toFixed(2), y = W.tilt.y.toFixed(2);
  if (x !== W.lastWx || y !== W.lastWy) { grid.style.setProperty('--wx', x); grid.style.setProperty('--wy', y); W.lastWx = x; W.lastWy = y; }   // a style write only when the lean changed
  paintWobbleDbg();
}
function doShake() {
  if (!S.lib) return;
  const t = shakeTarget([...S.movies, ...S.shows], S.lastRand, Math.random);
  if (!t) return;
  S.lastRand = { key: t.key, path: t.path }; W.lastFire = performance.now();
  try { if (!quiet && sfxShake) sfxShake(); } catch { /* silent */ }
  location.hash = playHash(t.path); route();                       // the same call a play link makes: a new <video> with autoplay at 0; if iOS refuses a play with no tap, the big pulsing Play is there
}
function paintWobbleDbg() {
  if (!W.dbg) return;
  const c = wobbleCtx(), f = (v) => (v == null ? '-' : Number(v).toFixed(1));
  W.dbg.textContent = `mode ${W.mode} beta ${f(W.beta)} gamma ${f(W.gamma)} lean ${f(W.tilt.x)},${f(W.tilt.y)} mag ${f(W.mag)} peaks ${W.shake.peaks.length}/3 ` +
    `tilt ${tiltAllowed(c) ? 'ok' : 'no'} shake ${shakeAllowed(c) ? 'ok' : 'no'} touch ${Math.round(c.sinceTouchMs / 100) / 10}s fired ${W.lastFire == null ? '-' : Math.round((performance.now() - W.lastFire) / 1000) + 's ago'}`;
}
/** Listeners exist only while the preference is on and the page can get readings; removing them when it goes off. */
function applyWobble() {
  W.mode = wobbleOf(S.ps && S.ps.get(UI_KEY));
  W.mv = mvNow();                                                  // read here (boot, every return to the page): the reduced-motion setting can only change while the page is away
  const want = W.mode > 0 && wobbleCapable() && !S.playing;       // the sensors are let go while a player is open: nothing under it leans or shakes, so nothing listens
  if (want && !W.on) {
    addEventListener('deviceorientation', onOrient);
    for (const ev of ['touchstart', 'touchend', 'pointerdown']) addEventListener(ev, onTouchStamp, { capture: true, passive: true });
    W.on = true; W.tilt = tiltState(); W.shake = shakeState();
  } else if (!want && W.on) {
    removeEventListener('deviceorientation', onOrient);
    for (const ev of ['touchstart', 'touchend', 'pointerdown']) removeEventListener(ev, onTouchStamp, { capture: true });
    W.on = false; W.beta = W.gamma = null; if (W.raf) cancelAnimationFrame(W.raf); W.raf = 0;
    const grid = $('#grid'); if (grid) { grid.style.removeProperty('--wx'); grid.style.removeProperty('--wy'); }
    W.lastWx = W.lastWy = null;
  }
  const wantMotion = want && W.mode === 2;                          // the shake sensor only runs at 'Tilt and shake'; tilt alone needs the orientation sensor only
  if (wantMotion && !W.motionOn) { addEventListener('devicemotion', onMotion); W.motionOn = true; }
  else if (!wantMotion && W.motionOn) { removeEventListener('devicemotion', onMotion); W.motionOn = false; }
  if (W.on && W.mode === 2 && sfxWarm) { try { sfxWarm(); } catch { /* silent */ } }   // the shake clips load only when a shake can happen (warmShake is idempotent)
  document.documentElement.toggleAttribute('data-wobble', W.on && W.mode > 0);
  if (W.dbg) paintWobbleDbg();
}
function initWobble() {
  if (/[?&]motion=debug\b/.test(location.search)) {                // an on-screen read-out for tuning; it only shows live values, nothing is written anywhere
    W.dbg = h('div', { id: 'mdbg', 'aria-hidden': 'true' }); document.body.append(W.dbg); setInterval(paintWobbleDbg, 250);
  }
  applyWobble();
  // iOS forgets the permission when the page closes: with the preference on and no answer yet, the first tap of the visit asks again (the system prompt comes from that tap, never on its own).
  if (W.mode > 0 && wobbleCapable() && [window.DeviceOrientationEvent, window.DeviceMotionEvent].some(needsMotionPermission)) {
    const ask = () => { removeEventListener('pointerup', ask, true); if (W.asked) return; W.asked = true; requestMotionPermission().then((ok) => { if (ok) applyWobble(); }); };
    addEventListener('pointerup', ask, true);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) { W.shake = shakeState(); W.tilt = tiltState(); } else applyWobble(); });   // also picks up a preference that arrived from the Pi
}

function openGrownups() {
  if ($('#gu')) return;
  const ui = () => S.ps && S.ps.get(UI_KEY);
  const seg = (label, opts, current, onPick, { disabled = false } = {}) => {
    const row = h('div', { class: 'gu-seg', role: 'group', 'aria-label': label });
    const paint = () => { const cur = current(); [...row.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === cur))); };
    opts.forEach((t, i) => row.append(h('button', { type: 'button', disabled, onclick: () => { const r = onPick(i); paint(); if (r && r.then) r.then(paint); } }, t)));
    paint(); return h('div', { class: 'gu-row' }, h('h3', {}, label), row);
  };
  const close = () => {
    const el = $('#gu'); if (el) el.remove();
    history.replaceState(history.state, '', location.pathname + location.search + (S.cur || '#/'));
    if (!S.cur) route();
  };
  const sheet = h('div', { id: 'gu', class: 'gu', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Grown-ups' },
    h('div', { class: 'gu-card' },
      h('h2', {}, 'Grown-ups'),
      seg('Sounds', SFX_LEVELS.map((l) => l[1]), () => sfxLevelOf(ui()), (i) => { S.ps.set(UI_KEY, withSfxLevel(ui(), i)); sfx('tap-poster'); }),
      seg('Spoken prompt', ['On', 'Off'], () => (voiceOn() ? 0 : 1), (i) => { S.ps.set(UI_KEY, withVoicePref(ui(), i === 0)); if (i === 1) stopPrompt(); }),
      seg('Wobble', WOBBLE_LEVELS, () => wobbleOf(ui()), chooseWobble, { disabled: !wobbleCapable() }),
      h('p', { class: 'gu-note', id: 'wobnote' }, wobbleCapable() ? 'Tilt makes the posters lean as the iPad tips. Shake picks a surprise to play. The iPad asks once.' : 'Wobble needs https (open https://kidsmedia.local).'),
      h('a', { class: 'gu-link', href: '/secure' }, 'Set up secure mode'),         // #54: the standalone page that walks a grown-up through trusting the box's certificate; here only, in the hidden sheet
      h('p', { class: 'gu-facts' }, `Build ${BUILD || '?'}  -  Device ${S.ps ? S.ps.id : '?'}`),
      h('button', { type: 'button', class: 'gu-close', onclick: close }, 'Close')));
  document.body.append(sheet);
  addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { removeEventListener('keydown', esc); close(); } });
  sheet.querySelector('.gu-close').focus({ preventScroll: true, focusVisible: false });
}

// ----------------------------------------------------------------- router --
// Hash routes: #/ (home), #/movie/<id>, #/show/<id>[/<season index>]. Every navigation is a real history
// entry, so the browser Back button, the iOS edge swipe and the on-screen Back button all agree. history.state
// carries a depth counter: Back goes back when there is somewhere to go, else home.
function route() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';   // #75: the mode belongs to each history entry, and WebKit gives a new entry 'auto': set it on every route, or Back puts the old offset on after our scrollTo
  if (location.hash === GROWNUPS_HASH) { openGrownups(); return; }   // the hidden grown-ups sheet: not a view, nothing underneath changes
  const st = history.state;
  let back = false;
  if (st && typeof st.i === 'number') { back = S.i != null && st.i < S.i; S.i = st.i; }
  else { S.i = S.i == null ? 0 : S.i + 1; history.replaceState({ i: S.i }, '', location.href); }
  const hint = S.backHint; S.backHint = false;
  if (location.hash === S.cur) return;
  back = back || hint;
  const wasPlaying = S.playing;
  S.cur = location.hash;
  closeSearch(); closeMenus();
  const link = parsePlayLink(location.hash, location.origin);
  if (back) sfx('page-back');                                 // the hero slides in from the left (data-arrive, set in showDetail); the sound starts with it
  if (link !== null) {                                       // the player, drawn over the page of the title it belongs to
    const m = S.media.get(link.path) || fileEntry(link.path, link.title);   // a file outside the catalogue still plays
    if (m.rec) { if (S.under !== m.kind + ':' + m.rec.id) showDetail(m.kind, m.rec, null); }   // a reload or a deep link: draw that page underneath
    else if (document.body.dataset.view !== 'home') showHomeView();
    if (!wasPlaying) sfx('play-pressed');
    openPlayer(m, link.path, link);
    return;
  }
  if (wasPlaying) {
    const cb = S.cb; closePlayer();
    if (cb && !cb.done && cb.link.xCancel) { S.cb = cb; follow(cb.link.xCancel); return; }   // closed with the button or Back: tell the Shortcut
    S.cb = null;
  }
  const [kind, id, n] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const rec = (kind === 'movie' || kind === 'show') ? S.byKey.get(kind + ':' + id) : null;
  if (wasPlaying && rec && S.under === kind + ':' + id) { scrollTo(0, 0); return; }   // Back from the player: the page underneath is as it was, shown from its top (#75)
  const prev = document.body.dataset.view;
  if (!rec) {
    setView('home'); S.under = null;
    for (const [k, el] of Object.entries({ home: $('#home'), movie: $('#movie'), show: $('#show') })) el.hidden = k !== 'home';
    updateTabs(); setColor(); renderRows(); scrollTo(0, 0);   // #75: every arrival is at the top. To give Back its old place again, scrollTo(0, S.homeY) here and save S.homeY = scrollY before leaving Home (one assignment each)
    if (prev !== 'home') renderStrip();                      // back on Home: the notch drops in if this is its first appearance, else it is simply there
    return;
  }
  const i = n != null && Number.isFinite(Number(n)) && kind === 'show' ? Math.min(Math.max(Number(n), 0), rec.seasons.length - 1) : null;   // '/next' and '/at/<path>' (old links) open the plain page
  showDetail(kind, rec, i, back);
  if (!back) { sfx('page-forward'); waitMotion(280, () => sfx('item-opened'), $('main.page:not([hidden]) .hero')); }   // the hero's first peak is 280 ms into its entrance at speed 1 (x the --spd the hero sees)
}

/** The footer toggle (#dock) is for Home only (#109): off Home it is display: none in CSS and inert here (no tap, no focus), and while search is open it is inert on Home too. One place decides, so a closing search never wakes a hidden toggle. */
function syncDock() { $('#dock').inert = dockInert(document.body.dataset.view, document.body.dataset.search === 'open'); }
/** The one place the view changes: the body's data-view, then the footer that follows it. */
function setView(v) { document.body.dataset.view = v; syncDock(); }

/** Make Home the visible page (used under the player for a file that has no title page). */
function showHomeView() {
  setView('home'); S.under = null;
  for (const [k, el] of Object.entries({ home: $('#home'), movie: $('#movie'), show: $('#show') })) el.hidden = k !== 'home';
  updateTabs(); setColor(); renderRows(); renderStrip();
}

/** Draw a movie or show page and make it the visible one. */
function showDetail(kind, rec, seasonIdx, back = false) {
  $('#' + kind).dataset.arrive = back ? 'back' : 'fwd';      // the hero's entrance direction, set with the page it belongs to and never changed on a standing page (a changed animation name restarts it)
  setView(kind); S.under = kind + ':' + rec.id;
  for (const [k, el] of Object.entries({ home: $('#home'), movie: $('#movie'), show: $('#show') })) el.hidden = k !== kind;
  updateTabs(); scrollTo(0, 0); setColor(rec.color);
  if (kind === 'movie') openMovie(rec); else openShow(rec, seasonIdx);
}

// --------------------------------------------------------------- identity --
// Every device is a user, and nobody chooses or creates anything. The device fingerprint (lib.js deviceFingerprint) goes to
// /state/v1/whoami and the Pi answers with this device's profile id, creating it the first time. The id is mirrored in
// localStorage for offline use only: the fingerprint, not storage, is the identity (so it survives cleared storage, the
// home-screen app and every address). Until the Pi answers the page runs from the cache, or on the local-only `guest`
// namespace on the very first launch, which moves into the first profile the Pi returns.
const ID = { fails: 0, timer: null, busy: false };
/** fetch with a time limit; a hung connection must never hang the app. */
async function fetchT(url, init = {}, ms = 8000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}
const myFingerprint = () => deviceFingerprint({
  ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints, screenWidth: screen.width, screenHeight: screen.height,
  dpr: devicePixelRatio, cores: navigator.hardwareConcurrency, colorDepth: screen.colorDepth, language: navigator.language,
});
const storedDevice = () => { const v = store.get(DEVICE_KEY, null); return typeof v === 'string' ? v : null; };
const newProfileState = (id) => createProfileState({ store, id, io: { fetchFn: (u, i) => fetchT(u, i, 10000), onChange: refreshFromState, onDirty: () => { if (SYNC.kick) SYNC.kick(); } } });

/** Ask the Pi who this device is. Resolves with readIdentity()'s result, or null when it cannot be reached. */
async function whoami() {
  try {
    const r = await fetchT('/state/v1/whoami?fp=' + encodeURIComponent(myFingerprint()), { cache: 'no-store' }, 6000);
    return r.ok ? readIdentity(await r.json()) : null;
  } catch { return null; }
}
/** Find out who this device is (single flight). A failure keeps what runs and tries again with the back-off; never blocks the UI. */
async function identify() {
  if (ID.busy) return;
  ID.busy = true; clearTimeout(ID.timer);
  try {
    const d = identityDecision({ active: S.ps.id, stored: storedDevice(), whoami: await whoami() });
    const known = d.id !== GUEST;
    if (known) store.set(DEVICE_KEY, d.id);
    if (d.switched) { S.ps = newProfileState(d.id); SYNC.fails = 0; if (known) migrateOnce(d.id); }
    if (d.migrateGuest) migrateGuest(d.id);
    if (d.switched) { refreshFromState(); }
    if (known) { ID.fails = 0; runSync(); }
    else { ID.fails++; ID.timer = setTimeout(() => { if (!document.hidden) identify(); }, backoffMs(ID.fails)); }
  } finally { ID.busy = false; }
}

// ----------------------------------------------------------- pull to refresh (v5.3, #34) --
// A deliberate pull-down on the Home view, from scroll position 0, reloads the app for real (the boot watchdog's routine, window.__kmRefresh: re-fetch the
// build files with cache 'reload', then location.reload()), so the installed app never needs deleting to pick up a new build. The indicator is a
// fixed element moved with transform and opacity only (never #home). Rules: one finger; the Home view; scrolled to the very top; no menu, search or
// long-press going; not from the notch, the sort control, the footer or a button; a sideways or upward start ends it; the finger must travel
// PULL_FIRE px (lib.js) and the first PULL_START px decide the direction. The non-passive touchmove exists only while a pull is being tracked.
function initPull() {
  // ONE element (v5.14, #46): the conventional activity indicator, 12 thin spokes fading round, grey-white, no disc. It stays where it is; only its opacity follows the pull.
  const spokes = Array.from({ length: 12 }, (_, k) => `<line x1="14" y1="3.2" x2="14" y2="8.4" transform="rotate(${k * 30} 14 14)" opacity="${(1 - k * 0.07).toFixed(2)}"/>`).join('');
  const ind = h('div', { id: 'ptr', 'aria-hidden': 'true' });
  ind.innerHTML = `<svg viewBox="0 0 28 28" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">${spokes}</svg>`;
  document.body.append(ind);
  let st = null, fired = false;                              // fired: one reload, so a second pull while the first is spinning does nothing
  const paintPull = (dy) => { ind.style.opacity = String(pullFrame(dy).opacity); };
  const end = (fire) => {
    if (!st) return;
    document.removeEventListener('touchmove', onMove);
    const active = st.active; st = null;
    if (active && fire) {                                    // stays where it is and spins once (CSS .firing), then the reload
      fired = true; ind.style.opacity = '1'; ind.classList.add('firing');       // S.holdDraw stays on: the page is about to be replaced
      sfx('page-forward');
      waitMotion(PULL_SPIN_MS, () => { if (window.__kmRefresh) window.__kmRefresh(); else { markRefresh(sessionStorage, Date.now()); location.reload(); } });
    } else if (active) {                                    // short of the threshold: fade out
      ind.classList.add('back'); ind.style.opacity = '0';
      wait(260, () => ind.classList.remove('back'));
      S.holdDraw = false; if (S.drawPending) { S.drawPending = false; renderRows(); }
    }
  };
  const onMove = (e) => {
    if (!st) return;
    if (e.touches.length !== 1) { end(false); return; }
    const t = e.touches[0], dx = t.clientX - st.x, dy = t.clientY - st.y;
    if (!st.axis) { st.axis = pullAxis(dx, dy); if (st.axis && st.axis !== 'v') { end(false); return; } }
    if (st.axis !== 'v') return;
    if (scrollY > 0) { end(false); return; }
    st.active = true; st.dy = dy; S.holdDraw = true;
    e.preventDefault();                                      // no native bounce: we draw the pull ourselves
    paintPull(dy);
  };
  document.addEventListener('touchstart', (e) => {
    if (st) { end(false); return; }
    if (fired || e.touches.length !== 1) return;
    const tg = e.target instanceof Element ? e.target : null;
    if (!pullMayStart({
      view: document.body.dataset.view, scrollY, menuOpen: openMenus.size > 0 || document.body.classList.contains('menu-open'),
      searchOpen: document.body.dataset.search === 'open', holding: !!document.querySelector('.holding'),
      onControl: !tg || !!tg.closest('#strip, .sortfix, #dock, #finder, .sresults, .tmenu, .tscrim, .round, #ptr') })) return;
    ind.classList.remove('back');
    st = { x: e.touches[0].clientX, y: e.touches[0].clientY, axis: '', active: false, dy: 0 };
    document.addEventListener('touchmove', onMove, { passive: false });
  }, { passive: true });
  document.addEventListener('touchend', () => end(!!st && st.active && pullReady(st.dy)), { passive: true });
  document.addEventListener('touchcancel', () => end(false), { passive: true });
}

// ------------------------------------------------------------------- sync --
const SYNC = { fails: 0, timer: null, deb: null };
const streaming = () => !!(S.playing && S.player && !S.player.video.paused && !S.player.video.ended);   // a film is playing: the box's link is busy carrying it
async function runSync() {
  if (!S.ps || streaming()) return;                          // no sync while a film streams; a pause, the end and the close each save a place, which asks for one (kick), and the 30 s tick comes again
  scenesRetry();                                             // saved scenes the Pi has not confirmed go again on every tick (#89)
  if (S.ps.guest) { identify(); return; }                    // not yet known: ask the Pi again instead of syncing
  clearTimeout(SYNC.timer);
  const r = await S.ps.cycle();
  if (r.ok) SYNC.fails = 0;
  else { SYNC.fails++; SYNC.timer = setTimeout(() => { if (!document.hidden) runSync(); }, backoffMs(SYNC.fails)); }
}
function startSync() {
  const kick = () => { clearTimeout(SYNC.deb); SYNC.deb = setTimeout(runSync, 800); };
  SYNC.kick = kick;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) runSync(); });
  addEventListener('storage', (e) => { if (e.key && e.key.startsWith('km.v1.p.' + S.ps.id + '.') && S.ps.adopt()) return; /* adopt() ran onChange, which redraws */ if (e.key && e.key.startsWith('km.v1.p.' + S.ps.id + '.outbox')) kick(); });
  addEventListener('online', runSync);
  setInterval(() => { if (!document.hidden && SYNC.fails === 0) runSync(); }, 30000);
  runSync();
}
/** The server brought something new: redraw what depends on the profile state. */
function refreshFromState() {
  if (!S.lib) return;
  renderRows();
  if (S.paintDetail && document.body.dataset.view !== 'home' && !S.playing) S.paintDetail();     // the big PLAY follows positions that arrived from the Pi
  if (gridSort && document.body.dataset.view === 'home') applySort();
  const p = played();
  for (const b of document.querySelectorAll('.heart[data-key]')) { const on = favorites().includes(b.dataset.key); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Remove from favorites' : 'Add to favorites'); }
  for (const shot of document.querySelectorAll('.ep[data-path] .shot')) {
    const on = !!p[shot.closest('.ep').dataset.path], mark = shot.querySelector('.seen-mark');
    if (on && !mark) shot.append(h('span', { class: 'seen-mark', 'aria-label': 'Watched' }, '✓')); else if (!on && mark) mark.remove();
  }
}
/** One time per profile: the old per-browser stores become entries of it. They stay in place as a backup. */
function migrateOnce(id) {
  const flag = pkey(id, 'migrated');
  if (store.get(flag, false)) return;
  store.set(flag, true);
  const old = { favorites: store.get(KEYS.favorites, null), played: store.get(KEYS.played, null), recent: store.get(KEYS.recent, null), sort: store.get(KEYS.sort, null), prefs: store.get(KEYS.prefs, null) };
  S.ps.putMany(migrationEntries(old));
}
/** One time: what was done on the local-only guest namespace (before the Pi had answered) goes into the first real profile, at = 1. */
function migrateGuest(toId) {
  const flag = 'km.v1.guest.migrated';
  if (store.get(flag, null)) return;
  store.set(flag, toId);
  const g = store.get(pkey(GUEST, 'state'), {}), out = {};
  for (const [k, e] of Object.entries(g || {})) if (e && e.v !== null && e.v !== undefined) out[k] = { v: e.v, at: 1 };
  S.ps.putMany(out);
}

// ------------------------------------------------------------------- boot --
// ---------------------------------------------------------------- child-proof touch (#37) --
// A young child pinches, mashes, long-presses, drags with a palm, swipes from the edge and walks away. This listens for all of it; every decision is a pure
// function in lib.js (tested). A page cannot stop the system gestures; Guided Access is the real mitigation (docs/web-ui.md says so).
// Press sounds start on pointerdown (#43): the rule per event is PRESS_DOWN in lib.js. Only the first finger of a gesture, and only on a control that is live (not disabled or inert).
function initPressSounds() {
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!e.isPrimary || !e.target.closest) return;
    for (const [sel, event] of PRESS_DOWN) {
      const el = e.target.closest(sel);
      if (!el || el.closest('[inert], [disabled]')) continue;
      if (sel === '#searchBtn' && $('#finder').dataset.open === 'true') return;
      if (sel === '#sx' && $('#finder').dataset.open !== 'true') return;
      sfxDown(pressSoundEvent(event, el.getAttribute('aria-pressed') === 'true'));
      return;
    }
  }, true);
}
function initGuard() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';   // #75: the browser never puts a page back at an old offset; every arrival is at the top
  const stop = (e) => { e.preventDefault(); };
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, stop, { passive: false });   // WebKit's pinch events
  document.addEventListener('contextmenu', (e) => { if (!(e.target.closest && e.target.closest('input, textarea'))) e.preventDefault(); });
  // one primary finger; a palm is not a tap; a second finger makes the gesture no tap
  let ts = touchState();
  const down = (e) => { ts = touchStep(ts, { type: 'down', id: e.pointerId, primary: e.isPrimary }); };
  const up = (e) => { ts = touchStep(ts, { type: 'up', id: e.pointerId }); };
  document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') down(e); }, true);
  document.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') up(e); }, true);
  document.addEventListener('pointercancel', (e) => { if (e.pointerType === 'touch') up(e); }, true);
  document.addEventListener('touchstart', (e) => {   // passive: a palm no longer stops the page scrolling; its tap is dropped at the click handler below
    const on = [...e.changedTouches].some((t) => isPalm(t.radiusX, t.radiusY));
    ts = touchStep(ts, { type: 'palm', on, first: e.touches.length === e.changedTouches.length });
  }, { capture: true, passive: true });
  // the mashing lock: one navigation tap through per MASH_MS; a tap that was part of a multi-finger gesture is dropped
  let lastNav = null;
  document.addEventListener('click', (e) => {
    if (ts.palm) { e.preventDefault(); e.stopImmediatePropagation(); return; }   // a palm is never a tap, anywhere (the player, the Grown-ups sheet, the search scrim included)
    if (swallowUntil > performance.now()) { swallowUntil = 0; e.preventDefault(); e.stopImmediatePropagation(); return; }   // the click that follows the tap that dismissed the tile menu
    const t = e.target.closest ? e.target.closest('a[href], button, [role="button"], .card, .ep') : null;
    if (!t || t.closest('.player, .gu, input')) return;
    if (!tapAllowed(ts)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (t.closest('.seg-label, .seg-arrow, .smitem, #tabs button, #sx, .heart, .pill')) return;   // a state toggle repeats freely, and does not start the navigation lock
    const now = performance.now();
    if (!mashDue(lastNav, now)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    lastNav = now;
  }, true);
  // a pinch that got through: when the fingers are up, put the page back at scale 1
  const vv = window.visualViewport;
  if (vv) {
    let fixing = 0;
    const unzoom = () => {
      if (!isZoomed(vv.scale) || ts.ids.length || fixing) return;
      const m = document.querySelector('meta[name="viewport"]'); if (!m) return;
      fixing = 1; m.setAttribute('content', VIEWPORT_NUDGE);
      setTimeout(() => { m.setAttribute('content', VIEWPORT_META); fixing = 0; }, 120);
    };
    vv.addEventListener('resize', unzoom); vv.addEventListener('scroll', unzoom);
    document.addEventListener('pointerup', () => setTimeout(unzoom, 200), true);
  }
  // away a long time: come back to Home, quietly (the playing position is already saved on hide)
  let hiddenAt = null;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    const at = hiddenAt; hiddenAt = null;
    if (shouldReturnHome(at, Date.now(), location.hash === '#/' || location.hash === '')) { closeMenus(); closeSearch(); location.hash = '#/'; }
  });
  // the history anchor: an edge swipe back on the first page stays in the app
  const seed = anchorAction(history.state, false);
  if (seed === 'seed') { history.replaceState({ i: 0, anchor: true }, '', location.href); history.pushState({ i: 1 }, '', location.href); }
  addEventListener('popstate', (e) => { if (anchorAction(e.state, true) === 'bounce') { e.stopImmediatePropagation(); history.go(1); } });
}

async function boot() {
  for (const t of ['pointerdown', 'touchstart', 'keydown']) addEventListener(t, () => { quiet = false; }, { capture: true, once: true, passive: true });   // first, so the press sound of that very touch is allowed
  document.addEventListener('click', endCalm, true); addEventListener('hashchange', endCalm, true);
  initGuard(); initPressSounds();
  startSfx();
  // A press that has no sound of its own: a poster, a sort label, the small switches. On click (the release), never on pointerdown: a swipe that starts on a poster must stay silent.
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.card:not([data-path]), .seg-label')) sfx('tap-poster'); }, true);
  document.addEventListener('fullscreenchange', settleStage);
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    const onDetail = document.body.dataset.view !== 'home';
    sfx('footer-toggle');
    setScope(nextScope(S.scope, b.dataset.tab, onDetail));
    if (onDetail) location.hash = '#/';
  });
  // Play links open the player synchronously inside the tap, so iOS lets the video start with sound.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#/play/"]');
    if (!a || e.defaultPrevented) return;
    e.preventDefault(); location.hash = a.getAttribute('href'); route();
  });
  addEventListener('hashchange', route);
  addEventListener('popstate', route);
  addEventListener('pageshow', () => { if (S.lib) renderRows(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.lib) renderRows(); });
  // The footer toggle's geometry is static CSS from the first paint (#48): --tp is a calc() of the pill's own width (container units) and fixed label boxes, nothing is measured or written here.
  const libP = (async () => {
    try { const r = await fetch('/data/library.json', { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return await r.json(); } catch { return null; }
  })();
  S.ps = newProfileState(startProfile(storedDevice()));      // the cache of the last known profile, or the guest namespace: no waiting
  if (!S.ps.guest) migrateOnce(S.ps.id);
  document.body.dataset.notch = recentOf(S.ps.state(), Infinity).length ? 'on' : 'off';   // before the first paint: whether the page reserves room for the notch (renderStrip corrects it once the catalogue is known)
  const lib = await libP;
  if (!lib) { revealToggle('plain'); $('#error').hidden = false; startSync(); identify(); return; }
  S.lib = lib; S.v = encodeURIComponent(lib.generated);
  const by = (a, b) => (sortKey(a.title) < sortKey(b.title) ? -1 : 1);
  S.movies = [...lib.movies]; S.shows = [...lib.shows];
  S.media = buildMediaIndex(S.movies, S.shows);
  S.items = [...S.movies, ...S.shows].sort(by);
  for (const m of S.movies) S.byKey.set('movie:' + m.id, m);
  for (const s of S.shows) S.byKey.set('show:' + s.id, s);
  S.scope = 'all';                            // launch on Home: neither tab selected
  buildGrid();
  applyScope();
  initSearch(); initPull(); if (AIR.ok) airProbe();
  initStrip();
  initWobble();
  new ResizeObserver(scheduleCaptions).observe($('#grid'));      // shown, hidden, resized or rotated: refit the captions
  addEventListener('orientationchange', scheduleCaptions);
  scheduleCaptions();
  route();
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => revealToggle('go'), TOGGLE_POP_DELAY_MS)));   // the first screen has been drawn: the toggle pops 250 ms later (a first load only: the attribute is 'wait' only then)
  if (calmOn) { scrollTo(0, 0); }      // a refresh comes back from the top; the page just appears, drawn (no fade: a body fade would hide the top band at first paint, #46)
  startSync(); identify();                                   // behind the running app: who is this device, then sync
  wait(3000, warmAtv);                                       // then the box's Apple TV list, once, so the first popup has rows
}
// A boot that throws must never leave the page blank: say so with the page's own error panel (Try again reloads).
boot().catch((e) => {
  try { console.error('boot failed:', e); revealToggle('plain'); $('#error').hidden = false; } catch { /* nothing left to show */ }
});
