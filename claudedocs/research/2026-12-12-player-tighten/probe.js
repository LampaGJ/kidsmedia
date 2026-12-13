// @pocTriage: (#112) in-page probe, injected before the app loads (context.addInitScript). It wraps EventTarget add/removeEventListener, setInterval/clearInterval, setTimeout/clearTimeout, requestAnimationFrame/cancelAnimationFrame, ResizeObserver, fetch and localStorage.setItem to keep live counts by kind and by the first app.js/lib.js/sfx.js line of the call stack, and exposes window.__probe.snapshot() and window.__probe.fires(). It also holds the tap-latency recorder (window.__lat). Nothing here changes what the app does; every wrapper calls the original with the original arguments.
(() => {
  if (window.__probe) return;
  const P = { listeners: new Map(), intervals: new Map(), timeouts: new Map(), rafs: new Map(), ros: new Map(), fires: { raf: {}, interval: {}, timeout: {} }, net: { fetch: 0, storageSet: 0, fetchUrls: {} } };
  const site = () => { const lines = (new Error().stack || '').split('\n'); for (const l of lines) { const m = /\/((?:app|lib|sfx)\.js|vendor\/magic\/[\w./-]+\.js)(?:\?[^:\s)]*)?:(\d+):\d+/.exec(l); if (m) return m[1].replace(/^vendor\/magic\//, 'magic/') + ':' + m[2]; } return 'other'; };
  const ids = new WeakMap(); let n = 0; const idOf = (o) => { let i = ids.get(o); if (!i) { i = ++n; ids.set(o, i); } return i; };
  const bump = (o, k) => { o[k] = (o[k] || 0) + 1; };
  // ---- listeners
  const add = EventTarget.prototype.addEventListener, rem = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (fn && (typeof fn === 'function' || typeof fn === 'object')) {
      const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture), k = idOf(this) + '|' + type + '|' + cap + '|' + idOf(fn);
      if (!P.listeners.has(k)) {
        P.listeners.set(k, { type, site: site(), ref: new WeakRef(this) });
        if (opts && typeof opts === 'object' && opts.once) add.call(this, type, () => { P.listeners.delete(k); }, { capture: cap, once: true });
        const sig = opts && typeof opts === 'object' ? opts.signal : null;
        if (sig) sig.addEventListener('abort', () => P.listeners.delete(k), { once: true });
      }
    }
    return add.call(this, type, fn, opts);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opts) {
    if (fn && (typeof fn === 'function' || typeof fn === 'object')) { const cap = typeof opts === 'boolean' ? opts : !!(opts && opts.capture); P.listeners.delete(idOf(this) + '|' + type + '|' + cap + '|' + idOf(fn)); }
    return rem.call(this, type, fn, opts);
  };
  // ---- timers and frames
  const sI = window.setInterval, cI = window.clearInterval, sT = window.setTimeout, cT = window.clearTimeout, rA = window.requestAnimationFrame, cA = window.cancelAnimationFrame;
  window.setInterval = function (fn, ms, ...a) { if (typeof fn !== 'function') return sI.call(this, fn, ms, ...a); const s = site(); const id = sI.call(this, function (...x) { bump(P.fires.interval, s); return fn.apply(this, x); }, ms, ...a); P.intervals.set(id, { site: s, ms }); return id; };
  window.clearInterval = function (id) { P.intervals.delete(id); return cI.call(this, id); };
  window.setTimeout = function (fn, ms, ...a) { if (typeof fn !== 'function') return sT.call(this, fn, ms, ...a); const s = site(); let id; id = sT.call(this, function (...x) { P.timeouts.delete(id); bump(P.fires.timeout, s); return fn.apply(this, x); }, ms, ...a); P.timeouts.set(id, { site: s, ms }); return id; };
  window.clearTimeout = function (id) { P.timeouts.delete(id); return cT.call(this, id); };
  window.requestAnimationFrame = function (cb) { const s = site(); let id; id = rA.call(this, (t) => { P.rafs.delete(id); bump(P.fires.raf, s); return cb(t); }); P.rafs.set(id, s); return id; };
  window.cancelAnimationFrame = function (id) { P.rafs.delete(id); return cA.call(this, id); };
  // ---- resize observers with at least one target
  if (window.ResizeObserver) {
    const o = ResizeObserver.prototype.observe, u = ResizeObserver.prototype.unobserve, d = ResizeObserver.prototype.disconnect;
    ResizeObserver.prototype.observe = function (t, ...r) { let s = P.ros.get(this); if (!s) { s = { site: site(), targets: new Set() }; P.ros.set(this, s); } s.targets.add(t); return o.call(this, t, ...r); };
    ResizeObserver.prototype.unobserve = function (t) { const s = P.ros.get(this); if (s) { s.targets.delete(t); if (!s.targets.size) P.ros.delete(this); } return u.call(this, t); };
    ResizeObserver.prototype.disconnect = function () { P.ros.delete(this); return d.call(this); };
  }
  // ---- network and storage writes
  const f = window.fetch; window.fetch = function (input, init) { P.net.fetch++; try { const u = new URL(typeof input === 'string' ? input : input.url, location.href).pathname; bump(P.net.fetchUrls, u); } catch { /* ignore */ } return f.apply(this, arguments); };
  const ss = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === window.localStorage) P.net.storageSet++; return ss.call(this, k, v); };
  // ---- collected or retained: every <video> the page creates is registered with a FinalizationRegistry, so a closed player's video that nothing holds is counted as collected after a forced collection
  P.video = { created: 0, collected: 0 };
  if (typeof FinalizationRegistry === 'function') {
    const reg = new FinalizationRegistry(() => { P.video.collected++; });
    const ce = Document.prototype.createElement;
    Document.prototype.createElement = function (name, ...r) { const e = ce.call(this, name, ...r); if (typeof name === 'string' && name.toLowerCase() === 'video') { P.video.created++; reg.register(e, 1); } return e; };
  }
  // ---- reading it back
  const kindOf = (rec) => { const t = rec.ref.deref(); if (!t) return 'collected'; if (t === window) return 'window'; if (t === document) return 'document'; if (t instanceof Node) return t.isConnected ? 'element' : 'detached'; return 'other'; };
  const tally = (iter, keyFn) => { const o = {}; for (const x of iter) bump(o, keyFn(x)); return Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1])); };
  P.snapshot = () => {
    const recs = [...P.listeners.values()].map((r) => ({ ...r, kind: kindOf(r) }));
    const by = { window: 0, document: 0, element: 0, detached: 0, other: 0, collected: 0 }; for (const r of recs) by[r.kind]++;
    const nonElement = recs.filter((r) => r.kind === 'window' || r.kind === 'document' || r.kind === 'other');
    return {
      listeners: by,
      listenersNonElementBySite: tally(nonElement, (r) => r.kind + ' ' + r.type + ' @' + r.site),
      listenersElementBySite: tally(recs.filter((r) => r.kind === 'element'), (r) => r.type + ' @' + r.site),
      listenersDetachedBySite: tally(recs.filter((r) => r.kind === 'detached'), (r) => r.type + ' @' + r.site),
      intervals: P.intervals.size, intervalsBySite: tally(P.intervals.values(), (r) => r.site + ' every ' + r.ms + 'ms'),
      timeouts: P.timeouts.size, timeoutsBySite: tally(P.timeouts.values(), (r) => r.site),
      rafs: P.rafs.size, rafsBySite: tally(P.rafs.values(), (s) => s),
      resizeObservers: P.ros.size, resizeObserversBySite: tally(P.ros.values(), (r) => r.site + ' x' + r.targets.size),
      nodes: document.getElementsByTagName('*').length, videos: document.getElementsByTagName('video').length,
      hasPlayerChildren: document.querySelector('#player') ? document.querySelector('#player').childElementCount : -1,
      net: { fetch: P.net.fetch, storageSet: P.net.storageSet }, videoElements: { ...P.video, retained: P.video.created - P.video.collected },
    };
  };
  P.firesNow = () => JSON.parse(JSON.stringify({ raf: P.fires.raf, interval: P.fires.interval, timeout: P.fires.timeout, fetch: P.net.fetch, storageSet: P.net.storageSet, fetchUrls: P.net.fetchUrls }));
  // a forced collection: JavaScriptCore frees on allocation pressure, so a burst of garbage objects and a few idle turns; weak references to detached nodes then clear (or do not, which is a retained node)
  P.gc = async () => { for (let r = 0; r < 4; r++) { let junk = []; for (let i = 0; i < 500; i++) junk.push(new Array(20000).fill(i + 0.5)); junk = null; await new Promise((res) => sT.call(window, res, 60)); } };
  window.__probe = P;
  P.orig = { setInterval: sI, clearInterval: cI, setTimeout: sT, requestAnimationFrame: rA };
  // ---- tap latency recorder: arm({ watch, tests: { name: 'js expression' }, timeout }) before the tap. t0 = the first pointerdown (capture, on window); for each named test, tM = the first mutation after which the expression is true, tF = the next animation frame after that
  const L = window.__lat = { done: true, res: null };
  L.arm = (spec) => {
    const watch = document.querySelector(spec.watch) || document.body, names = Object.keys(spec.tests), tests = {};
    for (const k of names) tests[k] = new Function('return (' + spec.tests[k] + ')');
    L.done = false; L.res = null;
    const r = { t0: null, delay: null, tM: {}, tF: {}, already: Object.fromEntries(names.map((k) => [k, !!tests[k]()])) };
    const onDown = (e) => { if (r.t0 == null) { r.t0 = performance.now(); r.delay = r.t0 - e.timeStamp; } };
    window.addEventListener('pointerdown', onDown, { capture: true });
    const fin = (timedOut) => { mo.disconnect(); window.removeEventListener('pointerdown', onDown, { capture: true }); L.res = { ...r, timedOut: !!timedOut }; L.done = true; };
    const check = () => { for (const k of names) if (r.t0 != null && r.tM[k] == null && tests[k]()) { r.tM[k] = performance.now(); rA.call(window, () => { r.tF[k] = performance.now(); if (names.every((x) => r.tF[x] != null)) fin(false); }); } };
    const mo = new MutationObserver(check);
    mo.observe(watch, { attributes: true, subtree: true, childList: true, characterData: true });
    sT.call(window, () => { if (!L.done) fin(true); }, spec.timeout || 2500);
  };
})();
