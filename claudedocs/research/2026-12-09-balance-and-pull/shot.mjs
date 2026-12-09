// @pocTriage spike: one WebDriver session against the iOS Simulator; run a page script, then take the page screenshot (no secrets, no deploy).
// usage: node shot.mjs <device name> <url> <script-file> <out.png> [css-selector ...]
// Each extra selector also gets an element screenshot <out>.<n>.png (the element's own pixels, so no web-view offset to correct).
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const [device, url, scriptFile, out, ...sels] = process.argv.slice(2);
const port = 4611, base = `http://localhost:${port}`;
const api = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
  const j = await r.json().catch(() => ({}));
  if (j?.value?.error) throw new Error(j.value.error + ': ' + (j.value.message || '').split('\n')[0]);
  return j.value;
};
const drv = spawn('/usr/bin/safaridriver', ['-p', String(port)], { stdio: 'ignore' });
let sid = null;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/status'); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const c = await api('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceName': device, 'safari:platformVersion': '26.5' }, firstMatch: [{}] } });
  sid = c.sessionId;
  await api('POST', `/session/${sid}/url`, { url });
  await new Promise((r) => setTimeout(r, 800));
  const v = await api('POST', `/session/${sid}/execute/sync`, { script: 'return (' + readFileSync(scriptFile, 'utf8') + ');', args: [] });
  const png = await api('GET', `/session/${sid}/screenshot`);
  writeFileSync(out, Buffer.from(png, 'base64'));
  for (const [i, sel] of sels.entries()) {
    const el = await api('POST', `/session/${sid}/element`, { using: 'css selector', value: sel });
    const eid = Object.values(el)[0];
    writeFileSync(out.replace(/\.png$/, `.${i}.png`), Buffer.from(await api('GET', `/session/${sid}/element/${eid}/screenshot`), 'base64'));
  }
  console.log(JSON.stringify(v));
} finally {
  if (sid) { try { await api('DELETE', `/session/${sid}`); } catch {} }
  drv.kill();
}
