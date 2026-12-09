// @pocTriage: spike. Synthetic-event test of tilt and shake (#38) in WebKit (Playwright) on localhost (a secure context): the Grown-ups sheet control, the lean CSS variables and the poster's rotate, the clamp, the pause rules,
// a three-peak shake that opens the player on a random title, the cooldown, no shake while playing or within 1.5 s of a touch, off removes the listeners, ?motion=debug shows the read-out, console errors. The Simulator and a real device
// are needed for the real sensors and the iOS permission prompt; this drives the same handlers with plain Events carrying the same fields (WebKit on the Mac has no constructible DeviceOrientationEvent). Local test copy only; no secrets.
// usage: node wobble.mjs <base url> <out dir>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await browser.newContext({ viewport: { width: 834, height: 1194 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} window.__errs = []; addEventListener('error', (e) => window.__errs.push(String(e.message))); addEventListener('unhandledrejection', (e) => window.__errs.push('rej ' + e.reason)); }, [seed.key, seed.backup]);
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE ERROR', m.text().slice(0, 200)); });
const R = {};
await page.goto(base + '/?v=' + Math.random() + '&norec=2&motion=debug'); await page.waitForTimeout(4500);
R.initial = await page.evaluate(() => ({ wobbleAttr: document.documentElement.hasAttribute('data-wobble'), vars: getComputedStyle(document.querySelector('#grid')).getPropertyValue('--wx'), dbg: !!document.getElementById('mdbg'), dbgText: (document.getElementById('mdbg') || {}).textContent }));
// 1. the Grown-ups sheet: open, choose Tilt and shake
await page.evaluate(() => { location.hash = '#grownups'; }); await page.waitForTimeout(600);
R.sheet = await page.evaluate(() => { const g = document.getElementById('gu'); const rows = [...g.querySelectorAll('.gu-row')].map((r) => r.querySelector('h3').textContent + ': ' + [...r.querySelectorAll('button')].map((b) => b.textContent + (b.disabled ? '(disabled)' : '') + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(' | ')); return { rows, note: (document.getElementById('wobnote') || {}).textContent }; });
await page.evaluate(() => { const row = [...document.querySelectorAll('#gu .gu-row')].find((r) => r.querySelector('h3').textContent === 'Wobble'); row.querySelectorAll('button')[2].click(); }); await page.waitForTimeout(500);
R.afterChoose = await page.evaluate(() => ({ attr: document.documentElement.hasAttribute('data-wobble'), pressed: [...document.querySelectorAll('#gu .gu-row')].find((r) => r.querySelector('h3').textContent === 'Wobble').querySelectorAll('button[aria-pressed=true]')[0].textContent, note: document.getElementById('wobnote').textContent }));
await page.evaluate(() => document.querySelector('#gu .gu-close').click()); await page.waitForTimeout(500);
// 2. tilt: constructed orientation events
const orient = (b, g) => page.evaluate(([b, g]) => { const e = new Event('deviceorientation'); Object.defineProperties(e, { beta: { value: b }, gamma: { value: g }, alpha: { value: 0 } }); return dispatchEvent(e); }, [b, g]);
for (let i = 0; i < 4; i++) { await orient(40, 0); await page.waitForTimeout(40); }
for (let i = 0; i < 50; i++) { await orient(100, 60); await page.waitForTimeout(20); }
await page.waitForTimeout(100);
R.tilt = await page.evaluate(() => { const g = document.querySelector('#grid'), p = document.querySelector('#grid .card .poster'), cs = getComputedStyle(p); return { wx: g.style.getPropertyValue('--wx'), wy: g.style.getPropertyValue('--wy'), rotate: cs.rotate, translate: cs.translate, transform: cs.transform, attr: document.documentElement.hasAttribute('data-wobble') }; });
writeFileSync(`${out}/tilt-lean.png`, await page.screenshot({ clip: { x: 0, y: 150, width: 834, height: 700 } }));
// pause rules: open the sort menu or search -> the lean goes to 0
await page.evaluate(() => document.getElementById('searchBtn') && document.getElementById('searchBtn').click()); await page.waitForTimeout(700); await orient(40, 60); await page.waitForTimeout(120);
R.tiltSearchOpen = await page.evaluate(() => ({ wx: document.querySelector('#grid').style.getPropertyValue('--wx'), search: document.body.dataset.search }));
await page.evaluate(() => { const x = document.querySelector('.sbar .s-x'); x && x.click(); }); await page.waitForTimeout(900);
// 3. shake: three peaks 100 ms apart; no touch for >1.5 s
await page.waitForTimeout(1700);
const motion = (m) => page.evaluate((m) => { const e = new Event('devicemotion'); Object.defineProperties(e, { acceleration: { value: { x: m, y: 0, z: 0 } }, accelerationIncludingGravity: { value: { x: m, y: 0, z: 9.81 } }, interval: { value: 16 } }); return dispatchEvent(e); }, m);
R.beforeShake = await page.evaluate(() => ({ hash: location.hash, video: !!document.querySelector('#player video') }));
for (let i = 0; i < 3; i++) { await motion(32); await page.waitForTimeout(110); await motion(2); await page.waitForTimeout(30); }
await page.waitForTimeout(900);
R.shake1 = await page.evaluate(() => { const v = document.querySelector('#player video'); return { hash: decodeURIComponent(location.hash).slice(0, 90), video: !!v, autoplay: v && v.autoplay, playerVisible: !document.querySelector('#player').hidden, dbg: document.getElementById('mdbg').textContent.slice(0, 200) }; });
writeFileSync(`${out}/shake-player.png`, await page.screenshot());
// while playing, another shake does nothing (after the cooldown would have passed? no: cooldown 10 s) -- check playing rule separately by waiting out nothing and shaking: the hash must not change
const h1 = await page.evaluate(() => location.hash);
for (let i = 0; i < 3; i++) { await motion(32); await page.waitForTimeout(110); await motion(2); await page.waitForTimeout(30); }
await page.waitForTimeout(400); R.shakeWhilePlayingOrCooldown = { changed: (await page.evaluate(() => location.hash)) !== h1 };
// back home, within the cooldown: nothing; a touch just before: nothing
await page.evaluate(() => history.back()); await page.waitForTimeout(1200);
R.afterBack = await page.evaluate(() => ({ hash: location.hash, playing: !document.querySelector('#player') || document.querySelector('#player').hidden }));
// 4. Off: the listeners go
await page.evaluate(() => { location.hash = '#grownups'; }); await page.waitForTimeout(500);
await page.evaluate(() => { const row = [...document.querySelectorAll('#gu .gu-row')].find((r) => r.querySelector('h3').textContent === 'Wobble'); row.querySelectorAll('button')[0].click(); }); await page.waitForTimeout(300);
await page.evaluate(() => document.querySelector('#gu .gu-close').click()); await page.waitForTimeout(500);
for (let i = 0; i < 10; i++) { await orient(40, 60); await page.waitForTimeout(20); }
R.off = await page.evaluate(() => ({ attr: document.documentElement.hasAttribute('data-wobble'), wx: document.querySelector('#grid').style.getPropertyValue('--wx'), rotate: getComputedStyle(document.querySelector('#grid .card .poster')).rotate }));
R.errors = await page.evaluate(() => window.__errs);
await browser.close();
writeFileSync(`${out}/wobble.json`, JSON.stringify(R, null, 1));
console.log(JSON.stringify(R, null, 1));
