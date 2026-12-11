// @pocTriage: (#96) in WebKit with STUBS (a stub is NOT a device): the Install Shortcut tap takes the iCloud link or the local download. The shipped SHORTCUT_ICLOUD is empty; a FAKE link is put in here only, by a route that serves web/secure-state.js
// with the constant filled in. www.icloud.com is a route too for the probe (it answers, fails or hangs), so no request leaves the Mac. This WebKit never loads a navigation to www.icloud.com (a plain location.assign from a script stays put and
// asks no route, as with a universal link on macOS), so the tap's navigation is read from the Navigation API's navigate event, as the other harnesses read the shortcuts:// opens; the page stays in front, as it does behind the Add Shortcut sheet. Quiet. Writes route-results.json here.
// Usage: node route.mjs   (the dev server on :8199: tools/dev-live.sh start). ONLY=regex limits the cases.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';   // pollable heartbeat, kept out of the repo
import { quiet } from '../_harness/quiet.mjs';
import { launch, stubs, tapBtn, away, back, runUrlOf, DEV, KS } from '../2026-12-10-fewer-taps/common.mjs';
const FAKE = 'https://www.icloud.com/shortcuts/' + '0123456789abcdef'.repeat(2);
const CASES = [
  { id: 'A link set, probe online, tap after it answered', url: FAKE, probe: 'online', tapAt: 1200, want: 'icloud' },
  { id: 'B link set, probe fails (no internet)', url: FAKE, probe: 'offline', tapAt: 1200, want: 'download' },
  { id: 'C link set, probe hangs: the 2.5 s timeout counts as offline', url: FAKE, probe: 'hang', tapAt: 3400, want: 'download' },
  { id: 'D link set, tap before the probe answered (it answers after 1.5 s)', url: FAKE, probe: 'slow', tapAt: 300, want: 'download' },
  { id: 'E link empty, online: the download, and no probe is made', url: '', probe: 'online', tapAt: 1200, want: 'download', noProbe: true },
  { id: 'F link empty, offline: the download', url: '', probe: 'offline', tapAt: 1200, want: 'download', noProbe: true }
];
const b = await launch();
const results = [];
const prog = progress('icloud-install-route', { dir: '/tmp/km96/progress', total: CASES.length, everyN: 1 });
const snap = (page) => page.evaluate((ks) => ({ cards: ks.map((k) => { const c = document.getElementById('c-' + k); return k + ':' + c.dataset.state + ':' + c.querySelector('.bt').textContent; }), nav: window.__nav.slice(), icloud: window.__icloud.slice(), saved: JSON.parse(localStorage.getItem('km.secure.v2') || 'null') }), KS);
for (const t of CASES) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(t.id)) continue;
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const seen = { probes: 0, files: 0, errs: [] };
  const real = await (await fetch(DEV + '/secure-state.js')).text();
  const EMPTY = "export const SHORTCUT_ICLOUD = { url: '', sha256: '' };";
  if (!real.includes(EMPTY)) throw new Error('the shipped constant is not the empty default');
  if (t.url) await ctx.route(/\/secure-state\.js(\?|$)/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: real.replace(EMPTY, "export const SHORTCUT_ICLOUD = { url: '" + t.url + "', sha256: 'x' };") }));
  await ctx.route('https://www.icloud.com/', async (r) => {
    seen.probes++;
    if (t.probe === 'offline') return r.abort();
    if (t.probe === 'hang') return;   // never answers: the page's own timeout ends it
    if (t.probe === 'slow') await new Promise((res) => setTimeout(res, 1500));
    return r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' });
  });
  await ctx.route('**/ca/KidsMediaSetup.shortcut', (r) => { seen.files++; r.fulfill({ status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=KidsMediaSetup.shortcut' }, body: 'x' }); });
  await ctx.route('**/state/v1/setup/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ v: 1, shortcut: false, profile: false, trusted: false, at: { shortcut: null } }) }));
  await ctx.addInitScript(stubs({ storage: {} }));
  await ctx.addInitScript("window.__icloud = []; if (window.navigation) navigation.addEventListener('navigate', (e) => { if (/^https:\\/\\/www\\.icloud\\.com\\/shortcuts\\//.test(e.destination.url)) window.__icloud.push(e.destination.url); });");
  const page = await ctx.newPage(); page.on('pageerror', (e) => seen.errs.push(String(e)));
  await page.goto(DEV + '/secure', { waitUntil: 'load' });
  await page.waitForTimeout(t.tapAt);
  const before = await snap(page);
  await tapBtn(page, 'shortcut'); await page.waitForTimeout(1200);
  const mid = await snap(page);
  const went = mid.icloud.length === 1 && mid.icloud[0] === FAKE ? 'icloud' : 'download';   // the one navigation the tap made to the share link, or the file came down
  await page.waitForTimeout(500); await away(page, true); await page.waitForTimeout(300); await back(page); await page.waitForTimeout(2200);   // the trip the Shortcuts app raises (hidden, visible, pageshow)
  const after = await snap(page), returned = after.nav.map((u) => runUrlOf(u).text);
  const others = KS.filter((k) => k !== 'shortcut').map((k) => before.cards.find((c) => c.startsWith(k + ':')) === after.cards.find((c) => c.startsWith(k + ':')));
  const armedOnce = after.saved && after.saved.added === true;
  const ok = went === t.want && (t.want === 'icloud' ? mid.icloud.length === 1 && seen.files === 0 : mid.icloud.length === 0 && seen.files === 1) && (!t.noProbe || seen.probes === 0) && (t.noProbe || seen.probes === 1) &&
    armedOnce && JSON.stringify(returned) === JSON.stringify(['ping']) && others.every(Boolean) && seen.errs.length === 0;
  results.push({ id: t.id, want: t.want, went, probes: seen.probes, icloudNavs: mid.icloud.length, files: seen.files, returnedRuns: returned, armed: armedOnce, othersUnchanged: others.every(Boolean), pageErrors: seen.errs.length, ok });
  console.log((ok ? 'ok   ' : 'FAIL ') + t.id + ' | went ' + went + ' (want ' + t.want + ') | probes ' + seen.probes + ' icloud navs ' + mid.icloud.length + ' files ' + seen.files + ' | runs after the return ' + JSON.stringify(returned) + ' | other cards unchanged ' + others.every(Boolean) + ' | page errors ' + seen.errs.length);
  await ctx.close(); prog.tick(results.length, { failed: results.filter((r) => !r.ok).length });
}
await b.close(); prog.done({ failed: results.filter((r) => !r.ok).length });
writeFileSync(fileURLToPath(new URL('./route-results.json', import.meta.url)), JSON.stringify(results, null, 1) + '\n');
console.log(results.filter((r) => !r.ok).length + ' of ' + results.length + ' cases failed');
process.exit(results.some((r) => !r.ok) ? 1 : 0);
