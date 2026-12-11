// @pocTriage: (simplify-redteam stage 5, commit 10) WebKit measurement of C11: --dock is one CSS calc tied to the toggle button's min-height, no ResizeObserver. At seven viewports: the calc resolved to pixels (a probe element with height: var(--dock)) against #dock.offsetHeight, and the bottom padding of #home and of a show page against the build before the change (HEAD's app.css and app.js served as the control). Also the same with --sab forced to 34px (a home bar), which the headless engine never has. Writes results-c11-dock.json next to this file; tests/lib.test.mjs reads it. Exit 0 when |calc - offsetHeight| < 1 px at every size.
// Usage: node c11-dock-check.mjs [base-sha]   base-sha: the commit whose web/app.css and web/app.js are the control (default HEAD). BASE defaults to the dev server on :8199. Silent: launch() calls quiet(context).
import { launch, wait } from './stage2-verify-common.mjs';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const show = (rev, f) => execFileSync('git', ['show', rev + ':web/' + f], { maxBuffer: 64 * 1024 * 1024, cwd: root }).toString();
const rev = process.argv[2] || 'HEAD';
const SIZES = [[1180, 820], [820, 1180], [390, 844], [320, 568], [844, 390], [744, 1133], [1024, 1366]];
const probe = (sab) => `(() => {
  if (${JSON.stringify(sab)}) document.documentElement.style.setProperty('--sab', ${JSON.stringify(sab || '')});
  const p = document.createElement('div'); p.style.cssText = 'position:fixed;left:-99px;top:0;width:1px;height:var(--dock);visibility:hidden'; document.body.append(p);
  const calcPx = p.getBoundingClientRect().height; p.remove();
  const d = document.querySelector('#dock'), btn = document.querySelector('#tabs button'), home = document.querySelector('#home');
  const r = {
    vw: innerWidth, vh: innerHeight, calcPx, dockOffsetHeight: d.offsetHeight, dockRectHeight: d.getBoundingClientRect().height,
    btnH: btn.getBoundingClientRect().height, btnMinH: getComputedStyle(btn).minHeight, homePaddingBottom: getComputedStyle(home).paddingBottom, inlineDock: document.documentElement.style.getPropertyValue('--dock'),
  };
  if (${JSON.stringify(sab)}) document.documentElement.style.removeProperty('--sab');
  return r;
})()`;
const run = async (control) => {
  const { b, ctx, page } = await launch('ipad');
  if (control) {
    const css = show(rev, 'app.css'), js = show(rev, 'app.js');
    await ctx.route(/\/app\.css/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: css }));
    await ctx.route(/\/app\.js/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: js }));
  }
  await page.goto(BASE + '/'); await wait(page, 3000);
  const rows = [];
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h }); await wait(page, 900);
    const row = await page.evaluate(probe(null));
    row.sab34 = await page.evaluate(probe('34px'));
    rows.push(row);
  }
  await b.close();
  return rows;
};
const work = await run(false), head = await run(true);
const out = {
  engine: 'WebKit (Playwright pw_run.sh)', control: rev,
  rows: work.map((w, i) => ({
    viewport: w.vw + 'x' + w.vh, calcPx: +w.calcPx.toFixed(2), dockOffsetHeight: w.dockOffsetHeight, dockRectHeight: +w.dockRectHeight.toFixed(2), diff: +Math.abs(w.dockOffsetHeight - w.calcPx).toFixed(2),
    btnH: +w.btnH.toFixed(2), btnMinH: w.btnMinH, homePaddingBottom: w.homePaddingBottom, headHomePaddingBottom: head[i].homePaddingBottom, headInlineDock: head[i].inlineDock, headDockOffsetHeight: head[i].dockOffsetHeight, workInlineDock: w.inlineDock,
    sab34: { calcPx: +w.sab34.calcPx.toFixed(2), dockOffsetHeight: w.sab34.dockOffsetHeight, diff: +Math.abs(w.sab34.dockOffsetHeight - w.sab34.calcPx).toFixed(2) },
  })),
};
out.pass = out.rows.every((r) => r.diff < 1 && r.sab34.diff < 1 && r.workInlineDock === '');
writeFileSync(fileURLToPath(new URL('./results-c11-dock.json', import.meta.url)), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out.rows.map((r) => [r.viewport, r.calcPx, r.dockOffsetHeight, r.diff, r.sab34.diff, r.homePaddingBottom, r.headHomePaddingBottom])), out.pass);
process.exit(out.pass ? 0 : 1);
