// @pocTriage spike: one WebDriver session against the iOS Simulator; run a flow script, then take N screenshots GAP ms apart (a frame strip of a slowed animation); no secrets, no deploy.
// usage: node seq.mjs <device name> <url> <flow-script-file> <out-prefix> <N> <gapMs> [read-script-file]
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const [device, url, scriptFile, out, N, gap, readFile] = process.argv.slice(2);
const port = 4614, base = `http://localhost:${port}`;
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
  await api('POST', `/session/${sid}/url`, { url }); await sleep(800);
  const v = await api('POST', `/session/${sid}/execute/sync`, { script: 'return (' + readFileSync(scriptFile, 'utf8') + ');', args: [] });
  for (let i = 0; i < Number(N); i++) { writeFileSync(`${out}-${i}.png`, Buffer.from(await api('GET', `/session/${sid}/screenshot`), 'base64')); await sleep(Number(gap)); }
  const rd = readFile ? await api('POST', `/session/${sid}/execute/sync`, { script: 'return (' + readFileSync(readFile, 'utf8') + ');', args: [] }) : null;
  console.log(JSON.stringify({ flow: v, read: rd }));
} finally { if (sid) await api('DELETE', `/session/${sid}`).catch(() => {}); drv.kill(); }
