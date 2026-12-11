// @pocTriage: (simplify-redteam stage 5, commit 3) scratch WebKit check of the perf JS: caption fit unchanged (same text, inline font size and clipped flag as the commit before, after boot, 9 tab toggles and a resize), the shake clips fetched only at 'Tilt and shake', the motion listener present only at that level, and --wx/--wy written only when the lean changes.
// Usage: node c3-check.mjs <head|new> <wobble 0|1|2>     head serves app.js and sfx.js of ecc4983 (before commit 3), new serves the working files. BASE defaults to the dev server on :8199. Sensors are synthetic events; silent via launch() -> quiet(context).
import { launch, tapSel, wait } from './stage2-verify-common.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const BASE = process.env.BASE || 'http://127.0.0.1:8199', MODE = process.argv[2] || 'new', WOB = Number(process.argv[3] || 0);
const INIT = `(() => { window.__L = []; window.__W = 0;
  const add = EventTarget.prototype.addEventListener, rm = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (t, ...a) { if (t === 'devicemotion' || t === 'deviceorientation') window.__L.push('+' + t); return add.call(this, t, ...a); };
  EventTarget.prototype.removeEventListener = function (t, ...a) { if (t === 'devicemotion' || t === 'deviceorientation') window.__L.push('-' + t); return rm.call(this, t, ...a); };
  const sp = CSSStyleDeclaration.prototype.setProperty; CSSStyleDeclaration.prototype.setProperty = function (n, ...a) { if (n === '--wx') window.__W++; return sp.call(this, n, ...a); };
})();`;
const { b, ctx, page } = await launch('ipad', INIT);
const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
const shake = []; page.on('request', (r) => { if (r.url().includes('/audio/sfx/shake/')) shake.push(r.url().split('/').pop()); });
if (MODE === 'head') for (const f of ['app.js', 'sfx.js']) {
  const old = execFileSync('git', ['show', 'ecc4983:web/' + f], { maxBuffer: 64 * 1024 * 1024, cwd: fileURLToPath(new URL('../../../', import.meta.url)) }).toString();
  await ctx.route(new RegExp('/' + f.replace('.', '\\.')), (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: old }));
}
await page.goto(BASE + '/'); await wait(page, 2000);
await page.evaluate((wob) => { const k = Object.keys(localStorage).find((x) => /^km\.v1\.p\..+\.state$/.test(x)) || 'km.v1.p.guest.state'; const st = JSON.parse(localStorage[k] || '{}'); if (wob) st['pref:ui'] = { v: { wobble: wob }, at: Date.now() }; else delete st['pref:ui']; localStorage[k] = JSON.stringify(st); }, WOB);
await page.reload(); await wait(page, 3500);
const caps = () => page.evaluate(() => [...document.querySelectorAll('#grid .t[data-title]')].filter((e) => e.offsetParent !== null).map((e) => e.textContent + '|' + e.style.fontSize + '|' + e.dataset.fit).join('\n'));
const out = { mode: MODE, wobble: WOB, engine: b.version() };
const hash = async (s) => (await page.evaluate(async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 16), s));
const cap0 = await caps();
out.visibleCaps = cap0.split('\n').length; out.clipped = (cap0.match(/\|clipped/g) || []).length; out.sigBoot = await hash(cap0);
out.boot = await page.evaluate(() => window.__kmBoot);
for (let i = 0; i < 9; i++) { await tapSel(page, '#tabs button[data-tab="' + (i % 2 ? 'movies' : 'shows') + '"]'); await wait(page, 450); }
out.sigAfterTabs = await hash(await caps());
await page.setViewportSize({ width: 820, height: 1180 }); await wait(page, 900); out.sigPortrait = await hash(await caps());
await page.setViewportSize({ width: 1180, height: 820 }); await wait(page, 900); out.sigBack = await hash(await caps());
out.sigBackMatchesBoot = out.sigBack === out.sigBoot || out.sigBack === out.sigAfterTabs;
// the shake clips fetched so far (boot and nothing else), then one touch
out.shakeFetchedAtBoot = new Set(shake).size;
await page.evaluate(() => { location.hash = '#/'; }); await wait(page, 800);
await tapSel(page, '#grid .card'); await wait(page, 800); await tapSel(page, '.round.back'); await wait(page, 900);
out.shakeFetchedAfterTouch = new Set(shake).size;
out.listeners = await page.evaluate(() => window.__L.join(' '));
// 40 identical orientation readings: --wx is written only while the lean is still moving
await page.evaluate(() => { window.__W = 0; });
for (let i = 0; i < 40; i++) { await page.evaluate(() => { const e = new Event('deviceorientation'); e.beta = 35; e.gamma = 20; dispatchEvent(e); }); await wait(page, 30); }
await wait(page, 300);
out.leanWritesFor40Readings = await page.evaluate(() => window.__W);
out.errors = errors;
console.log(JSON.stringify(out));
await b.close();
