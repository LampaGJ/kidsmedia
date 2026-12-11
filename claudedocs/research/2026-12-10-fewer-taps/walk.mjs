// @pocTriage: (#84, option B items 1 and 2) the flow walk of /secure after "one tap asks camera and motion together", "the Shortcut runs itself once on return" and "the Certificate card runs the Shortcut's certificate text, and trust follows by itself", in WebKit with STUBS (a stub is NOT a device). One line per step: expected, got, ok. Quiet. Writes walk-results.json here.
// Usage: node walk.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';   // pollable heartbeat, kept out of the repo
import { launch, open, snap, tapBtn, away, back, fmt, card, ty, golds, runUrlOf, DEV } from './common.mjs';
const b = await launch();
const out = [], prog = progress('secure-fewer-taps-walk', { dir: '/tmp/km84/progress', total: 38, everyN: 1 });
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
  await tapBtn(page, 'certificate'); await page.waitForTimeout(900); s = await snap(page); const uc = s.nav[1] ? runUrlOf(s.nav[1]) : {};
  line(F, '4 tap Install Certificate (page tap 2)', 'one scripted open from the tap: text certificate, the page as x-success and x-error; the card still reads "Install Certificate" and is gold; the one automatic trust run is armed', 'opens ' + s.nav.length + ' ' + JSON.stringify(uc) + '; ' + fmt(s, ['certificate']) + '; armed=' + (s.saved.trustAt > 0), s.nav.length === 2 && uc.text === 'certificate' && /\/secure$/.test(uc.xs || '') && /\/secure$/.test(uc.xe || '') && card(s, 'certificate').word === 'Install Certificate' && card(s, 'certificate').gold && s.saved.trustAt > 0);
  pi.at = 222; pi.profile = true;   // outside the page: the Shortcut pings the Pi, Safari fetches the profile, the grown-up taps Allow, Install and Done, and Shortcuts hands back to the page
  await page.goto(DEV + '/secure?result=certificate', { waitUntil: 'load' }); await page.waitForTimeout(2200); s = await snap(page); const ut = s.nav[0] ? runUrlOf(s.nav[0]) : {};
  line(F, '5 Shortcuts hands back with ?result=certificate: Trust Certificate runs by itself, ONCE (no page tap)', 'one scripted open on this page: text trust, no callbacks; the card reads "Trust Certificate" with a spinner; the arm is used up', 'opens ' + s.nav.length + ' ' + JSON.stringify(ut) + '; ' + fmt(s, ['certificate']) + '; armed=' + (s.saved.trustAt > 0), s.nav.length === 1 && ut.text === 'trust' && !ut.xs && !ut.xe && card(s, 'certificate').word === 'Trust Certificate' && card(s, 'certificate').mark === 'sp' && !s.saved.trustAt && !s.saved.certBack);
  st.trusted = true; await page.waitForURL(/kidsmedia\.local\/secure/, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(4800); s = await snap(page);
  line(F, '6 the https probe passes, the page hops to https', 'https page, Shortcut and Certificate green; nothing asked by itself; Camera gold and live, Motion dim but live', s.url.replace(/sct=\d+/, 'sct=N') + ' ' + fmt(s) + ' calls ' + s.calls.length, /^https:/.test(s.url) && card(s, 'shortcut').state === 'green' && card(s, 'certificate').state === 'green' && s.calls.length === 0 && card(s, 'camera').gold && card(s, 'camera').live && card(s, 'motion').live);
  await tapBtn(page, 'camera'); await page.waitForTimeout(1800); s = await snap(page);
  line(F, '7 tap Allow Camera (page tap 3): ONE tap asks both', 'motion asked first, camera second, both inside the same click; Camera and Motion both green; "All set" once; no Motion tap needed', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(',') + ' toasts ' + JSON.stringify(s.toasts), s.calls.length === 2 && /^motion:/.test(s.calls[0]) && /^camera:/.test(s.calls[1]) && ty(s.calls, 'motion').every((e) => ASK.includes(e)) && ty(s.calls, 'camera').every((e) => ASK.includes(e)) && card(s, 'camera').mark === 'mk-green' && card(s, 'motion').mark === 'mk-green' && s.toasts.length === 1 && /^All set/.test(s.toasts[0]) && golds(s) === 0);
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
// ---- I: the certificate run and the one automatic trust run
{
  const FRESHSC = (extra) => SAVED(Object.assign({ sc: 'ready', at: Date.now() - 60000 }, extra));
  const texts = (s) => s.nav.map((u) => runUrlOf(u).text).join(',');
  let r = await open(b, { cam: 'ok', motion: 'granted', storage: FRESHSC({}) }, DEV + '/secure'); let F = 'I1 an error comes back'; let s;
  await r.page.waitForTimeout(1500); await tapBtn(r.page, 'certificate'); await r.page.waitForTimeout(700);
  await r.page.goto(DEV + '/secure?errorMessage=The%20Pi%20is%20not%20reachable&errorCode=1', { waitUntil: 'load' }); await r.page.waitForTimeout(2200); s = await snap(r.page);
  line(F, 'Shortcuts answers with an error (the Pi was unreachable) and Safari loads /secure?errorMessage=...', 'no open on the new page; the card still reads "Install Certificate" and is gold; the Shortcut card is still green; the arm is used up', 'opens ' + s.nav.length + ' ' + fmt(s, ['shortcut', 'certificate']) + ' armed=' + (s.saved.trustAt > 0), s.nav.length === 0 && card(s, 'certificate').word === 'Install Certificate' && card(s, 'certificate').gold && card(s, 'shortcut').state === 'green' && !s.saved.trustAt);
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: FRESHSC({}) }, DEV + '/secure'); F = 'I2 back by hand';
  await r.page.waitForTimeout(1500); await tapBtn(r.page, 'certificate'); await r.page.waitForTimeout(700); r.pi.profile = true; await trip(r.page, 3200); s = await snap(r.page);
  line(F, 'the grown-up goes back to Safari by hand: the run stays paused and no callback comes, but the Pi saw the profile fetch', 'no automatic open (still only the tap\'s); the card reads "Trust Certificate" and is live', 'opens ' + texts(s) + '; ' + fmt(s, ['certificate']), s.nav.length === 1 && texts(s) === 'certificate' && card(s, 'certificate').word === 'Trust Certificate' && card(s, 'certificate').live);
  await tapBtn(r.page, 'certificate'); await r.page.waitForTimeout(700); s = await snap(r.page);
  line(F, 'the fallback: tap Trust Certificate', 'the Settings step as always (text settings, from the tap)', 'opens ' + texts(s), texts(s) === 'certificate,settings');
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: FRESHSC({ trustAt: Date.now() - 11 * 60 * 1000 }) }, DEV + '/secure?result=certificate'); F = 'I3 too late';
  await r.page.waitForTimeout(2200); s = await snap(r.page);
  line(F, 'the Install Certificate tap was 11 minutes ago and the callback comes now', 'the callback is not believed: no open; the card reads "Install Certificate"', 'opens ' + s.nav.length + ' ' + fmt(s, ['certificate']), s.nav.length === 0 && card(s, 'certificate').word === 'Install Certificate');
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: FRESHSC({}) }, DEV + '/secure?result=certificate'); F = 'I4 no tap on record';
  await r.page.waitForTimeout(2200); s = await snap(r.page);
  line(F, 'a /secure?result=certificate link that no Install Certificate tap started', 'no open; the card reads "Install Certificate"', 'opens ' + s.nav.length + ' ' + fmt(s, ['certificate']), s.nav.length === 0 && card(s, 'certificate').word === 'Install Certificate');
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: FRESHSC({ trustAt: Date.now() - 5000 }) }, 'https://kidsmedia.local/secure?result=certificate'); F = 'I5 already trusted';
  await r.page.waitForTimeout(2500); s = await snap(r.page);
  line(F, 'the callback arrives on https (the certificate is trusted already)', 'no open; the Certificate card is green; the arm is used up', 'opens ' + s.nav.length + ' ' + fmt(s, ['certificate']) + ' armed=' + (s.saved.trustAt > 0), s.nav.length === 0 && card(s, 'certificate').state === 'green' && !s.saved.trustAt);
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: FRESHSC({}) }, DEV + '/secure'); F = 'I6 once, then the button';
  await r.page.waitForTimeout(1500); await tapBtn(r.page, 'certificate'); await r.page.waitForTimeout(700);
  await r.page.goto(DEV + '/secure?result=certificate', { waitUntil: 'load' }); await r.page.waitForTimeout(2200); s = await snap(r.page);
  const l1 = 'opens ' + texts(s); const ok1 = texts(s) === 'trust';
  await trip(r.page, 800); await trip(r.page, 800); s = await snap(r.page);
  line(F, '1 the return runs trust; two more trips away and back', 'exactly one automatic open (text trust), never a second', l1 + ' then ' + texts(s), ok1 && texts(s) === 'trust');
  await tapBtn(r.page, 'certificate'); await r.page.waitForTimeout(700); s = await snap(r.page);
  line(F, '2 the Trust Certificate button as the fallback (Safari blocked the scripted open, or it was cancelled)', 'the button works as it always did: a second open from the tap, text trust', 'opens ' + texts(s), texts(s) === 'trust,trust');
  await r.ctx.close();
  r = await open(b, { cam: 'ok', motion: 'granted', storage: FRESHSC({}) }, DEV + '/secure'); F = 'I7 a ping uses it up';
  await r.page.waitForTimeout(1500); await tapBtn(r.page, 'certificate'); await r.page.waitForTimeout(700); await tapBtn(r.page, 'shortcut'); await r.page.waitForTimeout(700);
  const armed = (await snap(r.page)).saved.trustAt > 0;
  await r.page.goto(DEV + '/secure?result=certificate', { waitUntil: 'load' }); await r.page.waitForTimeout(2200); s = await snap(r.page);
  line(F, 'Install Certificate, then a tap on the Shortcut button (a ping), then a callback result=certificate', 'the ping used the arm up: no open on the new page', 'armed after the ping=' + armed + ' opens ' + s.nav.length, !armed && s.nav.length === 0);
  await r.ctx.close();
}
await b.close();
writeFileSync(fileURLToPath(new URL('./walk-results.json', import.meta.url)), JSON.stringify(out, null, 1));
prog.done({ failed: out.filter((x) => !x.ok).length });
console.log(out.filter((x) => !x.ok).length + ' of ' + out.length + ' steps failed');
