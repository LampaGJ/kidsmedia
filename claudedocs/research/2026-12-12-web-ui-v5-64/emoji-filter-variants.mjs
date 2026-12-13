import { createRequire } from 'node:module';
import { quiet } from '/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const F = { none: 'none', 'brightness(0)': 'brightness(0)', 'gray b.35': 'grayscale(1) brightness(.35)', 'gray c1.8 b.4': 'grayscale(1) contrast(1.8) brightness(.4)', 'gray b.15 c2': 'grayscale(1) brightness(.5) contrast(3)' };
const row = (f) => `<div style="display:flex;gap:30px;align-items:center;margin:14px 0"><div style="width:170px;height:60px;border-radius:30px;background:linear-gradient(180deg,#fff,#cfcfd6);display:flex;align-items:center;justify-content:center;gap:10px;color:#000;font:900 28px ui-rounded,system-ui"><span style="font-size:1.1em;filter:${F[f]}">📺</span>TV Shows</div><div style="width:170px;height:60px;border-radius:30px;background:linear-gradient(180deg,#fff,#cfcfd6);display:flex;align-items:center;justify-content:center;gap:10px;color:#000;font:900 28px ui-rounded,system-ui"><span style="font-size:1.1em;filter:${F[f]}">🍿</span>Movies</div><small style="color:#d6cfff;font:13px system-ui">${f}</small></div>`;
const ctx = await b.newContext({ viewport: { width: 560, height: 420 }, deviceScaleFactor: 2 }); await quiet(ctx);
const pg = await ctx.newPage(); await pg.setContent(`<body style="margin:0;padding:14px;background:#1b1140">${Object.keys(F).map(row).join('')}</body>`); await pg.screenshot({ path: '/tmp/p109/probe/emoji.png' }); await b.close();
