// @pocTriage: (#112) which feature of a <video> makes WebKit keep it after it is removed: each variant builds a video (the app's attributes and listeners, one at a time), plays it for 0.8 s, tears it down the way closePlayer does, forces collections and counts how many of N were collected (FinalizationRegistry). Playwright WebKit, quiet(context). Usage: node gc-experiments.mjs <baseUrl>
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const HERE = fileURLToPath(new URL('./', import.meta.url)), BASE = process.argv[2] || 'http://127.0.0.1:8762';
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await b.newContext({ hasTouch: true, isMobile: true }); await quiet(ctx); await ctx.addInitScript({ path: HERE + 'probe.js' });
const page = await ctx.newPage(); await page.goto(BASE + '/'); await page.waitForTimeout(1500);
const out = await page.evaluate(async () => {
  const url = '/media/Movies/Test/Test.mp4', sleep = (ms) => new Promise((r) => window.__probe.orig.setTimeout.call(window, r, ms)), res = {};
  const variants = {
    'plain: src, play, teardown': () => {},
    'attributes of the player (playsinline, preload, controlslist, x-webkit-airplay, disablepictureinpicture)': (v) => { v.setAttribute('playsinline', ''); v.setAttribute('preload', 'metadata'); v.setAttribute('controlslist', 'nofullscreen'); v.setAttribute('x-webkit-airplay', 'allow'); v.setAttribute('disablepictureinpicture', ''); v.disablePictureInPicture = true; },
    'listener webkitplaybacktargetavailabilitychanged': (v) => { v.addEventListener('webkitplaybacktargetavailabilitychanged', () => {}); },
    'listener webkitcurrentplaybacktargetiswirelesschanged': (v) => { v.addEventListener('webkitcurrentplaybacktargetiswirelesschanged', () => {}); },
    'media event listeners (timeupdate, pause, play, playing, ended, error, volumechange, progress, seeked)': (v) => { for (const t of ['timeupdate', 'pause', 'play', 'playing', 'ended', 'error', 'volumechange', 'progress', 'seeked', 'loadedmetadata', 'canplay']) v.addEventListener(t, () => {}); },
    'x-webkit-airplay attribute only': (v) => { v.setAttribute('x-webkit-airplay', 'allow'); },
  };
  for (const [name, setup] of Object.entries(variants)) {
    let collected = 0; const reg = new FinalizationRegistry(() => { collected++; }); const N = 4;
    for (let i = 0; i < N; i++) {
      await (async () => {
        const holder = document.createElement('div'); const v = document.createElement('video'); setup(v); holder.append(v); document.body.append(holder); reg.register(v, 1);
        v.src = url; try { await v.play(); } catch { /* muted autoplay may refuse */ } await sleep(800);
        v.pause(); v.removeAttribute('src'); v.load(); holder.remove();
      })();
    }
    for (let k = 0; k < 6; k++) await window.__probe.gc();
    res[name] = { created: N, collected };
  }
  return res;
});
for (const [k, v] of Object.entries(out)) console.log(String(v.collected).padStart(2) + ' of ' + v.created + ' collected  ' + k);
await b.close();
