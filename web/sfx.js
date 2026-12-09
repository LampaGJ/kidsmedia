// Sound effects (v5.1, #32): eighteen short clips from web/audio/sfx/, played through Web Audio. Every decision (is it on, how loud, is it
// too soon after the last one) is pure maths in lib.js (sfxAllowed, sfxGain, sfxDue); this file only owns the audio context.
//   - Unlocked on the first touch: iOS starts a context only inside a gesture, so the first pointerdown or touchend creates it, resumes
//     it and decodes the 18 clips (91 KB in all, fetched at start).
//   - Silent when the ringer switch is muted: Web Audio output follows the ringer on iOS (audioSession type 'ambient' is also asked for,
//     where Safari has it, so a clip never takes the audio focus from a playing video). Silent when the child's pref is off and under
//     prefers-reduced-motion, so nothing sounds without its motion.
//   - A clip that is not decoded yet, or a context that is not running, is skipped; there is no queue and no retry loop.
import { SFX_FILES, SHAKE_DIR, SHAKE_POOL, shakePick, sfxAllowed, sfxGain, sfxDue } from './lib.js?b=5.6.1';

const BASE = 'audio/sfx/';
const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
let ctx = null, loading = null, getUi = () => null, reducedMq = null;
const buffers = new Map(), lastAt = new Map();

const decode = (data) => new Promise((ok, no) => { const p = ctx.decodeAudioData(data, ok, no); if (p && p.catch) p.catch(no); });   // the callback form is the one older Safari has
// The bytes are fetched at start (no context needed, 91 KB); decoding waits for the context, which needs the first touch.
const raw = new Map();
const fetchAll = () => Promise.all(Object.entries(SFX_FILES).map(async ([event, file]) => {
  try {
    const r = await fetch(BASE + file);
    if (!r.ok) throw new Error(String(r.status));
    raw.set(event, await r.arrayBuffer());
  } catch (e) { console.debug('sfx not fetched:', event, e && e.message); }
}));
let fetching = null;
async function decodeAll() {
  await fetching;
  await Promise.all([...raw].map(async ([event, data]) => {
    try { buffers.set(event, await decode(data)); } catch (e) { console.debug('sfx not decoded:', event, e && e.message); }
    raw.delete(event);
  }));
}

function unlock() {
  if (!AC) return;
  try {
    if (!ctx) {
      ctx = new AC();
      try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* not there: the context still follows the ringer */ }
    }
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
      const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0);   // the silent tick iOS wants inside the gesture
    }
    if (!loading) loading = decodeAll();
    loadShakePool();
  } catch (e) { console.debug('sfx unlock failed:', e && e.message); }
}

/** Start listening for the first touch. `ui` returns the profile's pref:ui object. */
export function initSfx(ui) {
  getUi = ui;
  if (AC && !fetching) fetching = fetchAll();
  reducedMq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  const first = () => { unlock(); if (ctx && ctx.state === 'running') for (const t of ['pointerdown', 'touchend', 'keydown']) removeEventListener(t, first, true); };
  for (const t of ['pointerdown', 'touchend', 'keydown']) addEventListener(t, first, { capture: true, passive: true });
}

/** Play one event now. Returns true when a clip was started. */
export function sfx(event) {
  try {
    const u = getUi();
    if (!sfxAllowed({ ui: u, reduced: !!(reducedMq && reducedMq.matches) }) || document.hidden) return false;
    const gain = sfxGain(event, u);
    if (!gain) return false;
    const now = performance.now();
    if (!sfxDue(lastAt.get(event), event, now)) return false;
    if (!ctx || ctx.state !== 'running') { unlock(); return false; }
    const buf = buffers.get(event);
    if (!buf) return false;
    lastAt.set(event, now);
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = buf; g.gain.value = gain; src.connect(g); g.connect(ctx.destination); src.start(0);
    return true;
  } catch (e) { console.debug('sfx failed:', event, e && e.message); return false; }
}

// The shake pool: fetched and decoded lazily the first time the first touch has unlocked the context, fail-soft (a clip that does not load is simply not in
// the pool of the moment). One clip is played per call, never the one before it, at gain 1 through the same Web Audio path and the same pref and motion rules.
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
/** Start loading the shake pool (call after the first touch, once the context is running; harmless to call again). */
export const warmShake = () => { try { loadShakePool(); } catch { /* fail soft */ } };
/** Play one random clip of the pool. Returns true when one started. */
export function playShake() {
  try {
    const u = getUi();
    if (!sfxAllowed({ ui: u, reduced: !!(reducedMq && reducedMq.matches) }) || document.hidden || !sfxGain('tap-poster', u)) return false;
    if (!ctx || ctx.state !== 'running') { unlock(); return false; }
    loadShakePool();
    const ready = [...shakeBufs.keys()];
    if (!ready.length) return false;
    const j = shakePick(ready, ready.indexOf(shakeLast), Math.random), i = ready[j];
    shakeLast = i;
    const src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = shakeBufs.get(i); g.gain.value = sfxGain('tap-poster', u) >= 1 ? 1 : sfxGain('tap-poster', u); src.connect(g); g.connect(ctx.destination); src.start(0);
    return true;
  } catch (e) { console.debug('shake sfx failed:', e && e.message); return false; }
}
