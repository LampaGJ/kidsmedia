// @pocTriage: (simplify-redteam stage 5, commit 6) WebKit check that every served ?b= URL of the page and of /secure.html carries the build id read from web/index.html and returns 200. quiet(context) runs inside launch().
// Usage: node claudedocs/research/2026-12-10-simplify-redteam/c6-urls-check.mjs    BASE defaults to http://127.0.0.1:8199
import { readFileSync } from 'node:fs';
import { launch, wait } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const ID = readFileSync(new URL('../../../web/index.html', import.meta.url), 'utf8').match(/var B = '([^']+)'/)[1];
const { b, page } = await launch('ipad');
const seen = [];
page.on('response', (r) => { const u = r.url(); if (/[?&]b=/.test(u)) seen.push([u.replace(BASE, ''), r.status()]); });
await page.goto(BASE + '/'); await wait(page, 3000);
await page.goto(BASE + '/secure.html'); await wait(page, 1500);
const names = seen.map((s) => s[0].split('?')[0].replace(/^\//, ''));
const out = { id: ID, urls: seen.length, all200: seen.every((s) => s[1] === 200), allCarryId: seen.every((s) => s[0].endsWith('?b=' + ID)), names: [...new Set(names)].sort(), bad: seen.filter((s) => s[1] !== 200 || !s[0].endsWith('?b=' + ID)) };
out.pass = out.urls >= 5 && out.all200 && out.allCarryId && ['app.css', 'app.js', 'lib.js', 'sfx.js', 'secure-state.js'].every((n) => names.includes(n));
console.log(JSON.stringify(out)); await b.close(); process.exit(out.pass ? 0 : 1);
