// @pocTriage: (simplify-redteam stage 5) WebKit smoke gate for every web/ commit of the arc: loads the real app in Playwright WebKit (cutout's playwright-core), checks boot, the grid, one poster tap, the back button and /secure.html. Prints one JSON line, exit 0 on pass. Not a pipeline step.
// Usage: node claudedocs/research/2026-12-10-simplify-redteam/smoke.mjs        BASE defaults to http://127.0.0.1:8199 (tools/dev-live.sh start serves web/ as on disk).
// quiet(context) runs inside launch() (stage2-verify-common.mjs) right after the context is created, so nothing is audible. The iOS Simulator is not used.
import { launch, tapSel, wait } from './stage2-verify-common.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const { b, page } = await launch('ipad');
const errors = [];
const view = () => page.evaluate(() => document.body.dataset.view);
const until = async (want, ms) => { for (let t = 0; t < ms; t += 100) { const v = await view(); if (want.includes(v)) return v; await wait(page, 100); } return await view(); };
page.on('pageerror', (e) => errors.push('pageerror ' + String(e).slice(0, 160)));
// secure.html probes https://kidsmedia.local/healthz to learn whether the certificate is trusted (web/secure.html:266): on this Mac that request fails by design, so that one message is not an error there.
let onSecure = false;
page.on('console', (m) => { if (m.type() !== 'error') return; const t = m.text(); if (onSecure && /certificate for this server is invalid/.test(t)) return; errors.push('console.error ' + t.slice(0, 160)); });

const out = { engine: b.version(), base: BASE, checks: {} };
await page.goto(BASE + '/');
await wait(page, 3000);
out.checks.boot = (await page.evaluate(() => window.__kmBoot)) === 1;
out.cards = await page.evaluate(() => document.querySelectorAll('#grid .card').length);
out.checks.grid = out.cards > 0;
await tapSel(page, '#grid .card');
out.checks.opened = ['movie', 'show'].includes(await until(['movie', 'show'], 2000));
await wait(page, 700);   // the 400 ms navigation lock (mash guard) swallows a back tap that comes sooner
await tapSel(page, '.round.back');
out.checks.backHome = (await until(['home'], 2000)) === 'home';
out.checks.homeErrors = errors.length === 0;
const before = errors.length;
onSecure = true;
await page.goto(BASE + '/secure.html');
await wait(page, 1500);
out.secureCards = await page.evaluate(() => document.querySelectorAll('.card').length);
out.checks.secure = out.secureCards === 4 && errors.length === before;
out.errors = errors;
out.pass = Object.values(out.checks).every(Boolean);
console.log(JSON.stringify(out));
await b.close();
process.exit(out.pass ? 0 : 1);
