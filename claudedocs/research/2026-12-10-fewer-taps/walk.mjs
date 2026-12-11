// @pocTriage: (#84, option B items 1 and 2) the flow walk of /secure after "one tap asks camera and motion together" and "the Shortcut runs itself once on return", in WebKit with STUBS (a stub is NOT a device). One line per step: expected, got, ok. Quiet. Writes walk-results.json here.
// Usage: node walk.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';   // pollable heartbeat, kept out of the repo
import { launch, open, snap, tapBtn, away, back, fmt, card, ty, golds, runUrlOf, DEV } from './common.mjs';
const b = await launch();
const out = [], prog = progress('secure-fewer-taps-walk', { dir: '/tmp/km84/progress', total: 28, everyN: 1 });
const line = (flow, step, expected, got, ok) => { out.push({ flow, step, expected, got, ok: !!ok }); prog.tick(out.length, { failed: out.filter((x) => !x.ok).length }); console.log((ok ? 'ok   ' : 'FAIL ') + flow + ' | ' + step + ' | expected: ' + expected + ' | got: ' + got); };
const trip = async (page, ms = 2800) => { await away(page, true); await page.waitForTimeout(300); await back(page); await page.waitForTimeout(ms); };
const hop = () => 'https://kidsmedia.local/secure#setup=1&sc=ready&sct=' + Date.now();
const SAVED = (extra) => ({ 'km.secure.v2': JSON.stringify(Object.assign({ sc: 'unknown', at: 0, added: true, step: 'download', trusting: false }, extra)) });
const ASK = ['click', 'touchend'];
const runs = (s) => s.nav.length;

// ---- A: the happy path, with the two removed taps
{
  const { ctx, page, pi, st } = await open(b, { cam: 'ok', motion: 'granted' }, DEV + '/secure'); const F = 'A happy';
  await page.waitForTimeout(1500); let s = await snap(page);
  line(F, '0 nothing done', 'Shortcut gold "Install Shortcut"; the other three locked; one gold; nothing armed', fmt(s), card(s, 'shortcut').word === 'Install Shortcut' && golds(s) === 1 && ['certificate', 'camera', 'motion'].every((k) => card(s, k).mark === 'mk-locked') && !s.saved.autoAt && s.nav.length === 0);
  await tapBtn(page, 'shortcut'); await page.waitForTimeout(700); s = await snap(page);
  line(F, '1 tap Install Shortcut (page tap 1)', 'the file is fetched once; the card reads "Run Shortcut"; the one automatic run is armed; no scripted open yet', 'requests ' + st.reqs.join(',') + '; ' + fmt(s, ['shortcut']) + '; armed=' + (s.saved.autoAt > 0) + ' opens ' + s.nav.length, st.reqs.filter((x) => x === 'shortcut-file').length === 1 && card(s, 'shortcut').word === 'Run Shortcut' && s.saved.autoAt > 0 && s.nav.length === 0);
  await trip(page, 900); s = await snap(page); const u = s.nav[0] ? runUrlOf(s.nav[0]) : {};
  line(F, '2 the page leaves for Shortcuts (Add Shortcut) and comes back: the Shortcut runs by itself, ONCE (no page tap)', 'one open of shortcuts://x-callback-url/run-shortcut with name KidsMediaSetup, text ping and the page as x-success; the card still reads "Run Shortcut" (spinner); the attempt is used up', 'opens ' + s.nav.length + ' ' + JSON.stringify(u) + '; ' + fmt(s, ['shortcut']) + '; armed=' + (s.saved.autoAt > 0), s.nav.length === 1 && u.host === 'x-callback-url' && u.name === 'KidsMediaSetup' && u.text === 'ping' && /\/secure$/.test(u.xs || '') && card(s, 'shortcut').word === 'Run Shortcut' && card(s, 'shortcut').mark === 'sp' && !s.saved.autoAt && !!s.pend);
  pi.at = 111; await away(page, true); await page.waitForTimeout(300); await back(page); await page.waitForTimeout(2800); s = await snap(page);
  line(F, '3 Shortcuts ran it and phoned home; Safari is back', 'green "Shortcut Installed", Certificate gold; still exactly one scripted open (the return did not run it again)', fmt(s, ['shortcut', 'certificate']) + ' opens ' + s.nav.length, card(s, 'shortcut').state === 'green' && card(s, 'certificate').gold && s.nav.length === 1);
  await tapBtn(page, 'certificate'); await page.waitForTimeout(2800); s = await snap(page);
  line(F, '4 tap Install Certificate (page tap 2)', 'runs the Shortcut with "profile" (a scripted open from the tap); the button becomes "Trust Certificate"', 'opens ' + s.nav.length + ' text=' + (s.nav[1] ? runUrlOf(s.nav[1]).text : '-') + '; ' + fmt(s, ['certificate']), s.nav.length === 2 && runUrlOf(s.nav[1]).text === 'profile' && card(s, 'certificate').word === 'Trust Certificate');
  await tapBtn(page, 'certificate'); await page.waitForTimeout(900); await tapBtn(page, 'certificate'); await page.waitForTimeout(800); s = await snap(page);
  const spinning = card(s, 'certificate').mark === 'sp';
  line(F, '5 tap Trust Certificate twice (page taps 3 and 4: Settings, then the trust page)', 'Settings opens by the Shortcut (text settings, then trust); the card waits with a spinner', 'texts ' + s.nav.slice(2).map((x) => runUrlOf(x).text).join(',') + '; ' + (spinning ? 'spinner' : fmt(s, ['certificate'])), s.nav.slice(2).map((x) => runUrlOf(x).text).join(',') === 'settings,trust' && spinning);
  st.trusted = true; await page.waitForURL(/kidsmedia\.local\/secure/, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(4800); s = await snap(page);
  line(F, '6 the https probe passes, the page hops to https', 'https page, Shortcut and Certificate green; nothing asked by itself; Camera gold and live, Motion dim but live', s.url.replace(/sct=\d+/, 'sct=N') + ' ' + fmt(s) + ' calls ' + s.calls.length, /^https:/.test(s.url) && card(s, 'shortcut').state === 'green' && card(s, 'certificate').state === 'green' && s.calls.length === 0 && card(s, 'camera').gold && card(s, 'camera').live && card(s, 'motion').live);
  await tapBtn(page, 'camera'); await page.waitForTimeout(1800); s = await snap(page);
  line(F, '7 tap Allow Camera (page tap 5): ONE tap asks both', 'motion asked first, camera second, both inside the same click; Camera and Motion both green; "All set" once; no Motion tap needed', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(',') + ' toasts ' + JSON.stringify(s.toasts), s.calls.length === 2 && /^motion:/.test(s.calls[0]) && /^camera:/.test(s.calls[1]) && ty(s.calls, 'motion').every((e) => ASK.includes(e)) && ty(s.calls, 'camera').every((e) => ASK.includes(e)) && card(s, 'camera').mark === 'mk-green' && card(s, 'motion').mark === 'mk-green' && s.toasts.length === 1 && /^All set/.test(s.toasts[0]) && golds(s) === 0);
  await ctx.close();
}
// ---- B: the Motion card's button is the same combined ask
{
  const { ctx, page } = await open(b, { cam: 'ok', motion: 'granted' }, hop()); const F = 'B motion button';
  await page.waitForTimeout(2500); let s = await snap(page);
  line(F, '1 arrived by the hop', 'nothing asked; Camera gold, Motion dim but live', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.length, s.calls.length === 0 && card(s, 'camera').gold && card(s, 'motion').live);
  await tapBtn(page, 'motion'); await page.waitForTimeout(1800); s = await snap(page);
  line(F, '2 tap Allow Motion', 'the same combined ask: motion first, then camera, once each; both green; "All set" once', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(',') + ' toasts ' + s.toasts.length, s.calls.length === 2 && /^motion:/.test(s.calls[0]) && /^camera:/.test(s.calls[1]) && card(s, 'camera').mark === 'mk-green' && card(s, 'motion').mark === 'mk-green' && s.toasts.length === 1 && /^All set/.test(s.toasts[0]));
  await ctx.close();
}
// ---- C: a tap that is not on a button asks nothing and changes nothing
{
  const { ctx, page } = await open(b, { cam: 'ok', motion: 'granted' }, hop()); const F = 'C taps elsewhere';
  await page.waitForTimeout(2500); const s0 = await snap(page);
  await page.touchscreen.tap(600, 700); await page.waitForTimeout(400); await page.touchscreen.tap(300, 150); await page.waitForTimeout(400);
  const body = await page.evaluate(() => { const r = document.querySelector('#c-camera .n').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }); await page.touchscreen.tap(body[0], body[1]); await page.waitForTimeout(1500); const s = await snap(page);
  line(F, '1 tap an empty area, the header, a card title', 'no permission call; no card changes', 'calls ' + s.calls.length + '; ' + fmt(s, ['camera', 'motion']), s.calls.length === 0 && s.cards.every((c, i) => c.state === s0.cards[i].state && c.word === s0.cards[i].word));
  await ctx.close();
}
// ---- G: one tap, each card follows its own answer
{
  let r = await open(b, { cam: 'denied', motion: 'granted' }, hop()); let F = 'G1 camera blocked, motion allowed'; let s;
  await r.page.waitForTimeout(2200); await tapBtn(r.page, 'camera'); await r.page.waitForTimeout(1800); s = await snap(r.page);
  line(F, 'tap Allow Camera; the child allows motion and refuses the camera', 'Motion green "Motion Allowed"; Camera red "Camera Blocked"; one toast naming Settings, Safari, Camera; both asked once, motion first', fmt(s, ['camera', 'motion']) + ' ' + JSON.stringify(s.toasts) + ' calls ' + s.calls.join(','), card(s, 'motion').state === 'green' && card(s, 'camera').state === 'red' && card(s, 'camera').word === 'Camera Blocked' && s.toasts.length === 1 && /Camera is blocked/.test(s.toasts[0]) && s.calls.length === 2 && /^motion:/.test(s.calls[0]));
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'denied' }, hop()); F = 'G2 motion blocked, camera allowed';
  await r.page.waitForTimeout(2200); await tapBtn(r.page, 'motion'); await r.page.waitForTimeout(1800); s = await snap(r.page);
  line(F, 'tap Allow Motion; the child refuses motion and allows the camera', 'Camera green "Camera Allowed"; Motion red "Motion Blocked"; one toast naming Settings, Safari, Motion & Orientation; no "All set"', fmt(s, ['camera', 'motion']) + ' ' + JSON.stringify(s.toasts), card(s, 'camera').state === 'green' && card(s, 'motion').state === 'red' && card(s, 'motion').word === 'Motion Blocked' && s.toasts.length === 1 && /Motion is blocked/.test(s.toasts[0]));
  await r.ctx.close();
  r = await open(b, { cam: 'none', motion: 'granted' }, hop()); F = 'G3 no camera';
  await r.page.waitForTimeout(2200); await tapBtn(r.page, 'motion'); await r.page.waitForTimeout(1500); s = await snap(r.page);
  line(F, 'a device with no camera: tap Allow Motion', 'Camera stays red "No Camera" (not asked); Motion green; only the motion call', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(','), card(s, 'camera').word === 'No Camera' && card(s, 'camera').state === 'red' && card(s, 'motion').state === 'green' && s.calls.length === 1 && /^motion:/.test(s.calls[0]));
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'norequest' }, hop()); F = 'G4 no motion sensor';
  await r.page.waitForTimeout(2200); await tapBtn(r.page, 'camera'); await r.page.waitForTimeout(1500); s = await snap(r.page);
  line(F, 'a device with no motion sensor: tap Allow Camera', 'Motion stays red "No Motion" (not asked); Camera green; only the camera call', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(','), card(s, 'motion').word === 'No Motion' && card(s, 'motion').state === 'red' && card(s, 'camera').state === 'green' && s.calls.length === 1 && /^camera:/.test(s.calls[0]));
  await r.ctx.close();
  r = await open(b, { cam: 'gesture-once', motion: 'granted' }, hop()); F = 'G5 the camera refused at once';
  await r.page.waitForTimeout(2200); await tapBtn(r.page, 'camera'); await r.page.waitForTimeout(1800); s = await snap(r.page);
  const l1 = fmt(s, ['camera', 'motion']); const ok1 = card(s, 'motion').state === 'green' && card(s, 'camera').state === 'orange' && card(s, 'camera').live && card(s, 'camera').word === 'Allow Camera' && s.calls.length === 2;
  await tapBtn(r.page, 'camera'); await r.page.waitForTimeout(1800); s = await snap(r.page);
  line(F, 'an iOS that wants a tap of its own for the camera: tap Allow Camera, then tap it again', 'first tap: motion green, Camera still "Allow Camera" and live (a refusal at once is a missed tap, not a denial); second tap asks the camera only (motion is finished) and Camera goes green', l1 + ' then ' + fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(','), ok1 && card(s, 'camera').state === 'green' && s.calls.length === 3 && /^camera:/.test(s.calls[2]));
  await r.ctx.close();
}
// ---- H: the Shortcut runs itself once
{
  let r = await open(b, { cam: 'ok', motion: 'granted' }, DEV + '/secure'); let F = 'H1 no answer'; let s;
  await r.page.waitForTimeout(1200); await tapBtn(r.page, 'shortcut'); await r.page.waitForTimeout(500); await trip(r.page, 800); s = await snap(r.page);
  line(F, '1 install, return: the run goes out, Safari (or nothing) answers nothing', 'one scripted open; card "Run Shortcut" with the spinner; its button is live', 'opens ' + runs(s) + ' ' + fmt(s, ['shortcut']) + ' live=' + card(s, 'shortcut').live, runs(s) === 1 && card(s, 'shortcut').word === 'Run Shortcut' && card(s, 'shortcut').live);
  await trip(r.page, 800); await trip(r.page, 800); s = await snap(r.page);
  line(F, '2 two more trips away and back, still no answer', 'no second automatic run (still one open)', 'opens ' + runs(s), runs(s) === 1);
  await tapBtn(r.page, 'shortcut'); await r.page.waitForTimeout(600); s = await snap(r.page);
  line(F, '3 the Run Shortcut button as the fallback (Safari blocked the scripted open, or it was cancelled)', 'the button works as it always did: a second open from the tap, text ping, a ping on record', 'opens ' + runs(s) + ' ' + (s.nav[1] ? runUrlOf(s.nav[1]).text : '-') + ' pend=' + !!s.pend, runs(s) === 2 && runUrlOf(s.nav[1]).text === 'ping' && !!s.pend);
  await away(r.page, true); await r.page.waitForTimeout(300); await back(r.page); await r.page.waitForTimeout(4600); s = await snap(r.page);
  line(F, '4 nothing ran on the Pi after the manual run either (the Shortcut is not installed)', 'the card drops to "Install Shortcut"; never another automatic run', fmt(s, ['shortcut']) + ' opens ' + runs(s), card(s, 'shortcut').word === 'Install Shortcut' && runs(s) === 2);
  await trip(r.page, 800); s = await snap(r.page);
  line(F, '5 a failure never repeats it: another return after the card dropped', 'no open (still 2)', 'opens ' + runs(s), runs(s) === 2);
  await tapBtn(r.page, 'shortcut'); await r.page.waitForTimeout(500); await trip(r.page, 800); s = await snap(r.page);
  line(F, '6 a NEW Install Shortcut tap is a new attempt', 'its return runs the Shortcut once more (3 opens)', 'opens ' + runs(s), runs(s) === 3);
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: SAVED({ sc: 'ready', at: Date.now() - 60000, autoAt: Date.now() - 20000 }) }, DEV + '/secure'); F = 'H2 fresh answer';
  await r.page.waitForTimeout(1500); await trip(r.page, 800); s = await snap(r.page);
  line(F, 'a page that already has a fresh answer, armed, then a return', 'green "Shortcut Installed"; no scripted open', fmt(s, ['shortcut']) + ' opens ' + runs(s), card(s, 'shortcut').state === 'green' && runs(s) === 0);
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted' }, DEV + '/secure'); F = 'H3 never downloaded';
  await r.page.waitForTimeout(1200); await trip(r.page, 800); await trip(r.page, 800); s = await snap(r.page);
  line(F, 'two returns with no Install Shortcut tap', 'no scripted open; the card still reads "Install Shortcut"', 'opens ' + runs(s) + ' ' + fmt(s, ['shortcut']), runs(s) === 0 && card(s, 'shortcut').word === 'Install Shortcut');
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: SAVED({ autoAt: Date.now() - 11 * 60 * 1000 }) }, DEV + '/secure'); F = 'H4 too late';
  await r.page.waitForTimeout(1500); await trip(r.page, 800); s = await snap(r.page);
  line(F, 'the Install Shortcut tap was 11 minutes ago', 'no scripted open; the card reads "Run Shortcut" and its button works', 'opens ' + runs(s) + ' ' + fmt(s, ['shortcut']), runs(s) === 0 && card(s, 'shortcut').word === 'Run Shortcut');
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: SAVED({ autoAt: Date.now() - 20000 }) }, DEV + '/secure'); F = 'H5 a page loaded after the tap';
  await r.page.waitForTimeout(1800); s = await snap(r.page);
  line(F, 'Safari reloaded the page on the way back (a fresh load 20 s after the Install Shortcut tap)', 'it runs the Shortcut once by itself', 'opens ' + runs(s) + ' ' + fmt(s, ['shortcut']), runs(s) === 1 && card(s, 'shortcut').word === 'Run Shortcut' && !s.saved.autoAt);
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', pending: true, storage: SAVED({ autoAt: Date.now() - 20000 }) }, DEV + '/secure'); F = 'H6 a ping already out';
  await r.page.waitForTimeout(1800); s = await snap(r.page);
  line(F, 'a manual ping is already waiting when the page loads armed', 'no automatic open on top of it', 'opens ' + runs(s), runs(s) === 0);
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted' }, DEV + '/secure'); F = 'H7 the callback page';
  await r.page.waitForTimeout(1200); await tapBtn(r.page, 'shortcut'); await r.page.waitForTimeout(500); await trip(r.page, 800);
  await r.page.goto(DEV + '/secure?result=pong', { waitUntil: 'load' }); await r.page.waitForTimeout(1800); s = await snap(r.page);
  line(F, 'the auto run went out; Shortcuts answers "pong" and Safari loads /secure?result=pong', 'green "Shortcut Installed"; the answer does not run it again (no open on the new page)', fmt(s, ['shortcut']) + ' opens on this page ' + runs(s), card(s, 'shortcut').state === 'green' && runs(s) === 0);
  await r.ctx.close();
}
await b.close();
writeFileSync(fileURLToPath(new URL('./walk-results.json', import.meta.url)), JSON.stringify(out, null, 1));
prog.done({ failed: out.filter((x) => !x.ok).length });
console.log(out.filter((x) => !x.ok).length + ' of ' + out.length + ' steps failed');
