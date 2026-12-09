// @pocTriage spike: one WebDriver session against the iOS Simulator; install a probe, perform real (trusted) touch taps on listed selectors, print the probe's result (no secrets, no deploy).
// usage: node tap.mjs <device name> <url> <probe-install.js> <steps.json> <probe-read.js>
//   steps.json: [{ "sel": "#tabs button", "pauseMs": 1500, "hold": 60 }, ...]  (each step clicks the first match through the driver, then waits pauseMs; `hold` is not used)
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
const [device, url, installFile, stepsFile, readFile] = process.argv.slice(2);
const port = 4612, base = `http://localhost:${port}`;
const api = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
  const j = await r.json().catch(() => ({}));
  if (j?.value?.error) throw new Error(j.value.error + ': ' + (j.value.message || '').split('\n')[0]);
  return j.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const drv = spawn('/usr/bin/safaridriver', ['-p', String(port)], { stdio: 'ignore' });
let sid = null;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/status'); break; } catch { await sleep(200); } }
  const c = await api('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceName': device, 'safari:platformVersion': '26.5' } } });
  sid = c.sessionId;
  const run = (src, args = []) => api('POST', `/session/${sid}/execute/sync`, { script: src, args });
  await api('POST', `/session/${sid}/url`, { url });
  await run(readFileSync(installFile, 'utf8'));
  await sleep(4500);
  const out = [];
  for (const st of JSON.parse(readFileSync(stepsFile, 'utf8'))) {
    let eid;
    try { const el = await api('POST', `/session/${sid}/element`, { using: 'css selector', value: st.sel }); eid = Object.values(el)[0]; } catch { out.push({ sel: st.sel, error: 'no element' }); continue; }
    await api('POST', `/session/${sid}/element/${eid}/click`, {});   // Element Click: the driver taps the element's centre (Perform Actions is refused on iOS: move target out of bounds)
    await sleep(st.pauseMs ?? 1200);
  }
  console.log(await run('return (' + readFileSync(readFile, 'utf8') + ');'));
} finally {
  if (sid) await api('DELETE', `/session/${sid}`).catch(() => {});
  drv.kill();
}
