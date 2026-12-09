// @pocTriage spike: render the top row in the iOS Simulator and save element screenshots plus DOM rects of the four glyph families (sort icon in each mode, arrow in each direction, Play triangle, magnifying glass); align.py measures the ink (no secrets, no deploy).
// usage: node align.mjs <device name> <url> <outdir>
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
const [device, url, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const port = 4613, base = `http://localhost:${port}`;
const api = async (m, p, b) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) });
  const j = await r.json().catch(() => ({}));
  if (j?.value?.error) throw new Error(j.value.error + ': ' + (j.value.message || '').split('\n')[0]);
  return j.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const drv = spawn('/usr/bin/safaridriver', ['-p', String(port)], { stdio: 'ignore' });
let sid = null;
const STATES = [
  { name: 'book-asc', mode: 'title', dir: 'asc' }, { name: 'book-desc', mode: 'title', dir: 'desc' },
  { name: 'calendar-asc', mode: 'year', dir: 'asc' }, { name: 'calendar-desc', mode: 'year', dir: 'desc' },
  { name: 'star-asc', mode: 'score', dir: 'asc' }, { name: 'star-desc', mode: 'score', dir: 'desc' },
];
const SETUP = `var cb=arguments[arguments.length-1];var st=arguments[0];var d=document,s=function(ms){return new Promise(function(r){setTimeout(r,ms)})};
(async function(){var seg=d.querySelector('#sortHost .sortseg');
if(seg.querySelector('.smitem.sel').dataset.key!==st.mode){seg.querySelector('.seg-label').click();await s(900);seg.querySelector('.smitem[data-key="'+st.mode+'"]').click();await s(1200)}
var ar=seg.querySelector('.seg-arrow');if(ar.dataset.dir!==st.dir){ar.click();await s(1500)}
var R=function(e){if(!e)return null;var b=e.getBoundingClientRect();return {l:b.left,t:b.top,w:b.width,h:b.height}};
var pl=d.querySelector('.stplay');
cb(JSON.stringify({seg:R(seg),label:R(seg.querySelector('.seg-label')),icon:R(seg.querySelector('.seg-label svg')),arrow:R(ar.querySelector('svg')),arrowBtn:R(ar),search:R(d.querySelector('#searchBtn')),searchSvg:R(d.querySelector('#searchBtn svg')),play:R(pl),playSvg:R(pl&&pl.querySelector('svg')),line:R(seg).t+R(seg).h/2}))})()`;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/status'); break; } catch { await sleep(200); } }
  const c = await api('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceName': device, 'safari:platformVersion': '26.5' } } });
  sid = c.sessionId;
  await api('POST', `/session/${sid}/url`, { url }); await sleep(5500);
  const meta = {};
  for (const st of STATES) {
    const r = await api('POST', `/session/${sid}/execute/async`, { script: SETUP, args: [st] });
    meta[st.name] = JSON.parse(r);
    for (const [k, sel] of [['sort', '#sortHost .sortseg'], ['search', '#searchBtn'], ['play', '.stplay']]) {
      try {
        const el = await api('POST', `/session/${sid}/element`, { using: 'css selector', value: sel });
        writeFileSync(`${out}/${st.name}-${k}.png`, Buffer.from(await api('GET', `/session/${sid}/element/${Object.values(el)[0]}/screenshot`), 'base64'));
      } catch (e) { meta[st.name][k + 'Error'] = String(e.message); }
    }
  }
  writeFileSync(`${out}/rects.json`, JSON.stringify(meta, null, 1));
  console.log('saved', Object.keys(meta).length, 'states to', out);
} finally { if (sid) await api('DELETE', `/session/${sid}`).catch(() => {}); drv.kill(); }
