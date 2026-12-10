// @pocTriage: (#54 follow-up) Playwright WebKit check that the /secure page uses the one-word Shortcut name KidsMediaSetup everywhere: the Install link, the ping URL, the profile run URL and the return handling; and that no served file carries the old name. No data step.
import { createRequire } from 'node:module';
const require = createRequire('/private/tmp/eng-draft-443/node_modules/');
const { webkit } = require('playwright-core');
const base = process.argv[2] || 'http://127.0.0.1:8291';
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true });
const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
const out = {};
await p.route('**/state/v1/**', (r) => r.fulfill({ status: 404, body: '' }));
// 1. the Install link
await p.goto(base + '/secure');
await p.waitForSelector('#c-shortcut');
out.installHref = await p.evaluate(() => { const a = document.querySelector('#c-shortcut a[href], #c-shortcut button[data-href]'); return a ? a.getAttribute('href') : null; });
out.installLabel = await p.evaluate(() => document.querySelector('#c-shortcut .btn, #c-shortcut a')?.textContent.trim());
// 2. the ping URL: with the shortcut marked added, the button runs it; capture the navigation
await p.evaluate(() => localStorage.setItem('km.secure.v2', JSON.stringify({ added: true })));
await p.reload(); await p.waitForSelector('#c-shortcut');
const seen = [];
p.on('request', (r) => { if (r.url().startsWith('shortcuts:')) seen.push(r.url()); });
p.on('requestfailed', (r) => { if (r.url().startsWith('shortcuts:')) seen.push(r.url()); });
p.on('framenavigated', (f) => { if (f.url().startsWith('shortcuts:')) seen.push(f.url()); });
out.runLabel = await p.evaluate(() => document.querySelector('#c-shortcut .btn, #c-shortcut button')?.textContent.trim());
await p.evaluate(() => { document.querySelector('#c-shortcut .btn, #c-shortcut button')?.click(); });
await p.waitForTimeout(1500);
out.pingUrls = [...new Set(seen)];
out.pingNameOk = out.pingUrls.length === 0 ? 'not observable in WebKit (custom scheme is not surfaced); see module + pageRunUrlUsesConstant' : out.pingUrls.every((u) => /run-shortcut\?name=KidsMediaSetup&input=text&text=ping&x-success=/.test(u));
// the same builder, called from the served module, for ping and profile and with the return
const mod = await p.evaluate(async () => { const m = await import('/secure-state.js?b=5.28.0'); const back = location.origin + '/secure'; return { name: m.SHORTCUT_NAME, ping: m.buildShortcutUrl({ name: m.SHORTCUT_NAME, text: 'ping', successUrl: back, errorUrl: back }), profile: m.buildShortcutUrl({ name: m.SHORTCUT_NAME, text: 'profile' }), ret: m.parseReturn('?result=ready'), err: m.parseReturn('?errorMessage=x&errorCode=1'), has: m.hasCallback('?result=ready') }; });
out.module = mod;
// 3. the served files: no old name
const files = ['/secure', '/secure-state.js?b=5.28.0'];
out.oldNameHits = {};
for (const f of files) { const t = await (await ctx.request.get(base + f)).text(); out.oldNameHits[f] = (t.match(/Secure[-\s+]?Setup|Secure%20Setup/gi) || []).length; out[f + ' has KidsMediaSetup'] = /KidsMediaSetup/.test(t); }
out.oldFileStatus = (await ctx.request.get(base + '/ca/KidsMedia-Secure-Setup.shortcut')).status();
const nf = await ctx.request.get(base + '/ca/KidsMediaSetup.shortcut'); out.newFile = { status: nf.status(), type: nf.headers()['content-type'], bytes: (await nf.body()).length };
out.consoleErrors = errs.length; out.consoleErrorTexts = errs.map((e) => e.slice(0, 120));
const html = await (await ctx.request.get(base + '/secure')).text(); out.pageRunUrlUsesConstant = /buildShortcutUrl\(\{ name: SHORTCUT_NAME,/.test(html) && !/name=[A-Za-z]/.test(html.replace(/<style[\s\S]*?<\/style>/g, ''));
console.log(JSON.stringify(out, null, 1));
await b.close();
