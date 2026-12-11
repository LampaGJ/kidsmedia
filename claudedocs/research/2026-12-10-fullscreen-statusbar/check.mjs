// @pocTriage: (issue #95) loads the two probe pages in Playwright WebKit (iPad viewport, silent) and checks they run without a page error; desktop WebKit cannot show what an iPad does.
import { launch, wait } from '../2026-12-10-simplify-redteam/stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8210';
const { b, page } = await launch('ipad');
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
for (const p of ['fullscreen.html', 'standalone.html']) {
  await page.goto(`${BASE}/${p}`);
  await wait(page, 400);
  await page.click('#overlay');
  await page.click('#b-stage');
  await wait(page, 400);
  const txt = await page.evaluate(() => document.getElementById('out').textContent);
  console.log('==', p, '\n' + txt.split('\n').slice(0, 11).join('\n'));
}
console.log('page errors:', errors.length, errors.join(' | '));
await b.close();
