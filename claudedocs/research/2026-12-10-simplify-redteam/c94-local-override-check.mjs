// @pocTriage: (simplify-redteam, issue #94) the failing-then-passing check for the animation-speed multiplier: sets --spd on ONE element and asserts that a descendant's computed transition-duration follows it, that an element outside it does not, that a root change still moves everything, and that opacity-only fades do not move at all. Runs in Playwright WebKit against the live dev server (tools/dev-live.sh, web/ as on disk). quiet(context) runs inside launch() right after the context is created.
// Usage: node claudedocs/research/2026-12-10-simplify-redteam/c94-local-override-check.mjs      BASE defaults to http://127.0.0.1:8199. Exit 0 = every case passes, 1 = at least one fails.
import { launch, wait } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const { b, page } = await launch('ipad');
await page.goto(BASE + '/'); await wait(page, 3000);
// first listed transition-duration of an element, in ms; `prop` picks the one that belongs to a named property
const dur = (sel, prop) => page.evaluate(([s, p]) => {
  const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e);
  const names = c.transitionProperty.split(',').map((x) => x.trim()), ds = c.transitionDuration.split(',').map((x) => parseFloat(x) * 1000);
  const i = p ? names.indexOf(p) : 0; return i < 0 ? null : ds[i % ds.length];
}, [sel, prop]);
const setSpd = (sel, v) => page.evaluate(([s, x]) => { const e = s === ':root' ? document.documentElement : document.querySelector(s); if (x === null) e.style.removeProperty('--spd'); else e.style.setProperty('--spd', x); }, [sel, v]);
const cases = [];
const check = (name, got, want) => cases.push({ name, got, want, pass: got === want });

check('shipped: .poster transform release = 380 ms x 2', await dur('#grid .poster', 'transform'), 760);
await setSpd('#grid', '1');
check('--spd 1 on #grid: a descendant .poster follows (380 ms x 1)', await dur('#grid .poster', 'transform'), 380);
check('--spd 1 on #grid: .toggle button outside #grid keeps x 2', await dur('.toggle button', 'transform'), 760);
await setSpd('#grid', null);
await setSpd('.toggle', '3');
check('--spd 3 on .toggle: its button follows (380 ms x 3)', await dur('.toggle button', 'transform'), 1140);
check('--spd 3 on .toggle: #grid .poster outside keeps x 2', await dur('#grid .poster', 'transform'), 760);
await setSpd('.toggle', null);
await setSpd(':root', '1');
check('--spd 1 on :root: .poster follows (the harnesses set it at run time)', await dur('#grid .poster', 'transform'), 380);
check('--spd 1 on :root: .toggle button follows', await dur('.toggle button', 'transform'), 380);
await setSpd(':root', null);
// opacity-only fades run in real time at any multiplier
await setSpd(':root', '3');
check('--spd 3 on :root: the search field fade stays 220 ms (real time)', await dur('#finder > input', 'opacity'), 220);
check('--spd 3 on :root: the poster image fade stays 520 ms (real time)', await dur('#grid .poster img', 'opacity'), 520);
check('--spd 3 on :root: the poster image settle (transform) follows (520 ms x 3)', await dur('#grid .poster img', 'transform'), 1560);
await setSpd(':root', null);
console.log(JSON.stringify({ base: BASE, engine: b.version(), cases }, null, 1));
await b.close();
process.exit(cases.every((c) => c.pass) ? 0 : 1);
