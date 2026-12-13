// @pocTriage: (#112) renders the traced Apple TV badge (appletv-layers.json from trace-appletv.mjs) at the app's real glyph sizes on the app's dark page colour and a teal title colour, for a few pair scales, in Playwright WebKit with the shared quiet wrapper. Usage: node render-trace.mjs <outPng> [scale,scale,...]   (reads the JSON for scale 1 and re-runs the tracer for the others into /tmp)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { quiet } from '../../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const HERE = fileURLToPath(new URL('./', import.meta.url));
const [outPng = HERE + 'trace-preview.png', scalesArg = '1'] = process.argv.slice(2);
const layers = [];
for (const k of scalesArg.split(',')) { execFileSync('node', [HERE + 'trace-appletv.mjs', '--pair-scale', k], { stdio: 'ignore' }); layers.push([k, JSON.parse(readFileSync(HERE + 'appletv-layers.json', 'utf8'))]); }
const svg = (L, px) => `<svg viewBox="0 0 24 24" width="${px}" height="${px}" style="display:block"><path d="${L.badge}" fill="#1c1c1e" stroke="rgba(255,255,255,.28)" stroke-width=".6"/><path d="${L.glyphs}" fill="#e8e8ed"/></svg>`;
const row = (k, L, bg) => `<div style="display:flex;gap:10px;align-items:center;margin:6px;padding:8px;background:${bg};border-radius:10px"><b style="color:#ccc;font:11px sans-serif;width:30px">${k}x</b>${[20, 30, 38, 40, 44].map((px) => svg(L, px)).join('')}</div>`;
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await b.newContext({ viewport: { width: 330, height: layers.length * 120 + 20 }, deviceScaleFactor: 2 }); await quiet(ctx);
const page = await ctx.newPage();
await page.setContent('<body style="margin:0;background:#000">' + layers.map(([k, L]) => row(k, L, '#1b1140') + row(k, L, '#0e7c86')).join('') + '</body>');
await page.screenshot({ path: outPng, scale: 'device' });
await b.close();
