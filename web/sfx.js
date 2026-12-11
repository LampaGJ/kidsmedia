// Sound effects (v5.1, #32; instant playback v5.11, #43): eighteen short clips from web/audio/sfx/, played through Web Audio. Every decision (is it on, how loud, is it
// too soon after the last one, which event starts on pointerdown) is pure maths in lib.js; this file only owns the audio context.
//   - The context is created at load, suspended (iOS allows that before a gesture and decodeAudioData works on it), and ALL 18 clips are fetched and decoded in the background
//     right after the first paint (91 KB), so the decoded buffers are waiting when the first finger lands. One gain node per clip is made once and reused.
//   - It is resumed from the earliest gesture there is (pointerdown or touchstart, capture phase) and again on visibilitychange and pageshow and whenever it is not running
//     (iOS puts it in 'interrupted' after a call or a lock); a one-sample silent buffer is played at that moment so the first real sound does not pay for a cold output.
//   - A sound asked for while the context is still resuming starts the moment it is running if that is within 300 ms; older than that it is dropped, never late.
//   - Press sounds start on pointerdown (sfxDown), click-time sounds on click (sfx): the rule per event is in lib.js (PRESS_DOWN).
//   - Silent when the ringer switch is muted (Web Audio follows the ringer on iOS; audioSession type 'ambient' is also asked for where Safari has it, so a clip never takes the
//     audio focus from a playing video). Silent when the child's pref is off and under prefers-reduced-motion, so nothing sounds without its motion.
//   - ?sfx=debug or ?motion=debug shows the last measured latency (landing to source.start), the context's baseLatency and outputLatency, the decode time and the bytes.
import { SFX_FILES, SHAKE_DIR, SHAKE_POOL, shakePick, sfxAllowed, sfxGain, sfxDue, clickAfterDown, latencyMs, wobbleOf } from './lib.js?b=5.55.0';

const BASE = 'audio/sfx/';
const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
let ctx = null, getUi = () => null, reducedMq = null, loading = null, dbg = null;
const buffers = new Map(), gains = new Map(), lastAt = new Map(), downAt = new Map();
const stats = { state: null, baseLatency: null, outputLatency: null, bytes: 0, wallMs: null, decodeMs: 0, clips: 0, lastDown: 0, last: null, byEvent: {} };

const decode = (data) => new Promise((ok, no) => { const p = ctx.decodeAudioData(data, ok, no); if (p && p.catch) p.catch(no); });   // the callback form is the one older Safari has
function makeCtx() {
  if (ctx || !AC) return ctx;
  try { ctx = new AC({ latencyHint: 'interactive' }); } catch { try { ctx = new AC(); } catch { ctx = null; } }
  if (!ctx) return null;
  try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* not there: the context still follows the ringer */ }
  stats.state = ctx.state; stats.baseLatency = ctx.baseLatency ?? null;
  ctx.onstatechange = () => { stats.state = ctx.state; paintDebug(); };
  return ctx;
}
// All 18 clips: fetched and decoded in the background (a suspended context decodes). One clip that fails is simply silent.
async function loadAll() {
  const t0 = performance.now();
  await Promise.all(Object.entries(SFX_FILES).map(async ([event, file]) => {
    try {
      const r = await fetch(BASE + file);
      if (!r.ok) throw new Error(String(r.status));
      const data = await r.arrayBuffer(); stats.bytes += data.byteLength;
      const d0 = performance.now(); const buf = await decode(data); stats.decodeMs += performance.now() - d0;
      const g = ctx.createGain(); g.connect(ctx.destination);
      buffers.set(event, buf); gains.set(event, g); stats.clips++;
    } catch (e) { console.debug('sfx not loaded:', event, e && e.message); }
  }));
  stats.wallMs = performance.now() - t0; paintDebug();
}
function prime() {
  try { const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0); } catch { /* cold start costs a few ms: nothing lost */ }
}
/** Ask the context to run; inside a gesture this resolves in a few ms. Returns the promise (never rejects). */
function resume() {
  if (!ctx) return Promise.resolve();
  if (ctx.state === 'running') return Promise.resolve();
  let p; try { p = ctx.resume(); } catch { return Promise.resolve(); }
  prime();
  return p && p.then ? p.catch(() => {}) : Promise.resolve();
}

function note(event, from, tStart) {
  const ms = latencyMs(stats.lastDown, tStart);
  stats.last = { event, from, ms, state: ctx.state }; stats.byEvent[event] = stats.last;
  stats.outputLatency = ctx.outputLatency ?? null; stats.baseLatency = ctx.baseLatency ?? null;
  paintDebug();
}
function paintDebug() {
  if (!dbg) return;
  const l = stats.last, f = (x) => (x == null ? '-' : (Math.round(x * 1000) / 1000));
  dbg.textContent = `sfx ${stats.state} | clips ${stats.clips}/18 ${(stats.bytes / 1024).toFixed(0)} KB decode ${f(Math.round(stats.decodeMs))} ms wall ${f(stats.wallMs && Math.round(stats.wallMs))} ms | base ${f(stats.baseLatency)} s out ${f(stats.outputLatency)} s | last ${l ? `${l.event} ${l.from} ${l.ms == null ? '-' : l.ms + ' ms'} ${l.state}` : '-'}`;
}

function startNow(event, gain, from) {
  const buf = buffers.get(event), g = gains.get(event);
  if (!buf || !g) return false;
  const src = ctx.createBufferSource();
  g.gain.value = gain; src.buffer = buf; src.connect(g);
  const t = performance.now(); src.start(0);
  note(event, from, t);
  return true;
}
function play(event, from) {
  try {
    const u = getUi();
    if (!sfxAllowed({ ui: u, reduced: !!(reducedMq && reducedMq.matches) }) || document.hidden) return false;
    const gain = sfxGain(event, u);
    if (!gain || !ctx) return false;
    const now = performance.now();
    if (from === 'click' && clickAfterDown(downAt.get(event), now)) return false;       // the press already sounded
    if (!sfxDue(lastAt.get(event), event, now)) return false;
    if (from === 'down') downAt.set(event, now);
    if (ctx.state !== 'running') {                                                      // still resuming: start the moment it runs, if that is soon
      lastAt.set(event, now);
      resume().then(() => { if (ctx.state === 'running' && performance.now() - now < 300) startNow(event, gain, from + '+resume'); });
      return false;
    }
    lastAt.set(event, now);
    return startNow(event, gain, from);
  } catch (e) { console.debug('sfx failed:', event, e && e.message); return false; }
}
/** A click-time sound: drops itself when the same event already played from pointerdown. */
export const sfx = (event) => play(event, 'click');
/** A press sound, called from pointerdown. */
export const sfxDown = (event) => play(event, 'down');

/** Start everything: the context now, the clips after the first paint, the gesture listeners for the rest of the page's life. `ui` returns the profile's pref:ui object. */
export function initSfx(ui) {
  getUi = ui;
  reducedMq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  if (!makeCtx()) return;
  if (/[?&](sfx|motion)=debug\b/.test(location.search)) {
    dbg = document.createElement('div'); dbg.id = 'sfxdbg';
    dbg.style.cssText = 'position:fixed;left:6px;right:6px;bottom:calc(env(safe-area-inset-bottom) + 96px);z-index:var(--z-grown);font:600 20px/1.3 ui-monospace,monospace;color:#9ff;background:rgba(0,0,0,.8);padding:6px 10px;border-radius:12px;pointer-events:none';
    document.body.append(dbg); paintDebug();
  }
  const first = () => { requestAnimationFrame(() => setTimeout(() => { if (!loading) loading = loadAll(); }, 0)); };   // after the first paint
  if (document.readyState === 'complete') first(); else addEventListener('load', first, { once: true });
  let warmed = false;
  const gesture = () => {
    stats.lastDown = performance.now();                                                 // the landing: latency is measured from here
    if (ctx && ctx.state !== 'running') resume();
    if (!warmed && wobbleOf(getUi()) === 2) { warmed = true; warmShake(); }            // the shake pool: on the first touch, only while 'Tilt and shake' is on (not latched while the level is lower)
  };
  for (const t of ['pointerdown', 'touchstart', 'keydown']) addEventListener(t, gesture, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
  addEventListener('pageshow', () => resume());
}

// The shake pool: fetched and decoded only while the wobble setting is 'Tilt and shake' (the first touch warms it, or turning that level on), fail-soft (a clip that does not load is simply not in the pool of
// the moment). One clip is played per call, never the one before it, at gain 1 through the same Web Audio path and the same pref and motion rules.
const shakeBufs = new Map();
let shakeLoading = null, shakeLast = null;
function loadShakePool() {
  if (shakeLoading || !ctx) return shakeLoading;
  shakeLoading = Promise.all(SHAKE_POOL.map(async (name, i) => {
    try {
      const r = await fetch(BASE + SHAKE_DIR + name);
      if (!r.ok) throw new Error(String(r.status));
      shakeBufs.set(i, await decode(await r.arrayBuffer()));
    } catch (e) { console.debug('shake clip not loaded:', name, e && e.message); }
  }));
  return shakeLoading;
}
/** Start loading the shake pool (harmless to call again). */
export const warmShake = () => { try { loadShakePool(); } catch { /* fail soft */ } };
/** Play one random clip of the pool. Returns true when one started. */
export function playShake() {
  try {
    const u = getUi(), gain = sfxGain('tap-poster', u);
    if (!sfxAllowed({ ui: u, reduced: !!(reducedMq && reducedMq.matches) }) || document.hidden || !gain || !ctx) return false;
    if (ctx.state !== 'running') { resume(); return false; }
    loadShakePool();
    const ready = [...shakeBufs.keys()];
    if (!ready.length) return false;
    const j = shakePick(ready, ready.indexOf(shakeLast), Math.random), i = ready[j];
    shakeLast = i;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = shakeBufs.get(i); g.gain.value = Math.min(1, gain); src.connect(g); g.connect(ctx.destination); src.start(0);
    return true;
  } catch (e) { console.debug('shake sfx failed:', e && e.message); return false; }
}
