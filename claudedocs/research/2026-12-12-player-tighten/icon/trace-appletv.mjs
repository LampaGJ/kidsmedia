// @pocTriage: (#112) reproducible trace of the owner's Apple TV reference image (../reference/apple-tv-reference.png, sha256 in the README) into the two path strings of ICONS.appletv. Steps: (1) crop and upscale 4x (Lanczos), (2) threshold the near-black badge and, in a second pass, the light glyphs (the apple and the "tv"), (3) trace each bitmap with potrace into Bezier curves, (4) map pixel coordinates into the 24 x 24 icon box: the badge fills 1..23 (its rim stroke included), the glyph pair keeps its place and size inside the badge (times --pair-scale about the badge centre), (5) write appletv-layers.json. Nothing is redrawn by hand; the numbers below are measurements of the image.
// Usage: node trace-appletv.mjs [--pair-scale 1.0] [--rim 0.6] [--dy 0]   (needs magick and potrace on PATH; writes trace/ and appletv-layers.json beside this script)
// Deterministic: the same PNG, flags and tool versions give the same strings.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const HERE = fileURLToPath(new URL('./', import.meta.url)), PNG = HERE + '../reference/apple-tv-reference.png', T = HERE + 'trace/';
mkdirSync(T, { recursive: true });
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? parseFloat(process.argv[i + 1]) : d; };
const PAIR = arg('pair-scale', 1), RIM = arg('rim', 0.6), DY = arg('dy', 0), K = 4;
const sh = (cmd, args) => execFileSync(cmd, args, { maxBuffer: 1 << 28 });
const sha = createHash('sha256').update(readFileSync(PNG)).digest('hex');

// ---- what is where in the image (source pixels): the badge box and the glyph region, both measured, not typed in
const trimBox = (args) => sh('magick', [PNG, ...args, '-format', '%@', 'info:']).toString().match(/(\d+)x(\d+)\+(\d+)\+(\d+)/).slice(1).map(Number);   // w h x y of the non-border part
const [bw, bh, bx, by] = trimBox(['-colorspace', 'Gray', '-threshold', '50%', '-negate']);           // badge = the dark squircle on the light page
const gx = Math.round(bx + 0.07 * bw), gy = Math.round(by + 0.25 * bh), gw = Math.round(0.86 * bw), gh = Math.round(0.5 * bh);   // glyph search window: the middle of the badge, clear of its rounded corners and edge shading
const [gbw, gbh, gbx, gby] = trimBox(['-crop', `${gw}x${gh}+${gx}+${gy}`, '+repage', '-colorspace', 'Gray', '-threshold', '45%']);   // light glyphs on the dark badge: the trim keeps the light part
const glyphBox = { x: gx + gbx, y: gy + gby, w: gbw, h: gbh };

// ---- bitmaps for potrace (black = traced): upscale 4x with Lanczos first so the edges are smooth
const pbm = (name, crop, thr, negate) => { sh('magick', [PNG, '-crop', crop, '+repage', '-colorspace', 'Gray', '-filter', 'Lanczos', '-resize', K * 100 + '%', '-threshold', thr, ...(negate ? ['-negate'] : []), T + name + '.pbm']); };
const BCROP = { x: bx - 6, y: by - 6, w: bw + 12, h: bh + 12 }, GCROP = { x: gx, y: gy, w: gw, h: gh };
sh('magick', [PNG, '-crop', `${BCROP.w}x${BCROP.h}+${BCROP.x}+${BCROP.y}`, '+repage', '-colorspace', 'Gray', '-filter', 'Lanczos', '-resize', K * 100 + '%', '-threshold', '50%', '-fill', 'red', '-draw', 'color 0,0 floodfill', '-fill', 'black', '+opaque', 'red', '-fill', 'white', '-opaque', 'red', '-blur', '0x3', '-threshold', '50%', T + 'badge.pbm']);   // the page is flood-filled from the corner, so the badge is the whole squircle (its glyphs are part of it), then the edge is smoothed
pbm('glyphs', `${GCROP.w}x${GCROP.h}+${GCROP.x}+${GCROP.y}`, '45%', false);        // light glyphs -> white; potrace is told to trace white with --invert below
const trace = (name, extra = []) => { sh('potrace', ['--svg', '--unit', '1', '--turdsize', '8', '--alphamax', '1.1', '--opttolerance', '1.0', '--flat', ...extra, '-o', T + name + '.svg', T + name + '.pbm']); return readFileSync(T + name + '.svg', 'utf8'); };
const badgeSvg = trace('badge'), glyphSvg = trace('glyphs', ['--invert']);

// ---- parse potrace's path (m, l, c, z; relative or absolute) into absolute commands, then an affine map
function parse(d) {
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g), out = []; let i = 0, cx = 0, cy = 0, sx = 0, sy = 0, cmd = null; const n = () => parseFloat(toks[i++]);
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    if (C === 'M') { let x = n(), y = n(); if (rel) { x += cx; y += cy; } out.push(['M', x, y]); cx = sx = x; cy = sy = y; cmd = rel ? 'l' : 'L'; }
    else if (C === 'L') { let x = n(), y = n(); if (rel) { x += cx; y += cy; } out.push(['L', x, y]); cx = x; cy = y; }
    else if (C === 'C') { const a = [n(), n(), n(), n(), n(), n()]; if (rel) for (let k = 0; k < 6; k += 2) { a[k] += cx; a[k + 1] += cy; } out.push(['C', ...a]); cx = a[4]; cy = a[5]; }
    else if (C === 'Z') { out.push(['Z']); cx = sx; cy = sy; }
    else throw new Error('unsupported command ' + cmd);
  }
  return out;
}
const pathOf = (svg) => {   // the path data and the potrace transform (translate + scale(1 or 0.1, -1 or -0.1)) as an affine on its numbers
  const d = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1]).join(' ');
  const tr = /translate\(([-\d.]+),([-\d.]+)\) scale\(([-\d.]+),([-\d.]+)\)/.exec(svg);
  const [tx, ty, sx, sy] = tr ? tr.slice(1).map(Number) : [0, 0, 1, 1];
  return parse(d).map((c) => c[0] === 'Z' ? c : [c[0], ...c.slice(1).map((v, k) => k % 2 === 0 ? tx + sx * v : ty + sy * v)]);   // -> pixels of the 4x crop
};
const map = (cmds, f) => cmds.map((c) => c[0] === 'Z' ? c : [c[0], ...c.slice(1).map((v, k) => k % 2 === 0 ? f.x(v) : f.y(v))]);
function inkBox(cmds) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, px = 0, py = 0; const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const c of cmds) { if (c[0] === 'M' || c[0] === 'L') { add(c[1], c[2]); px = c[1]; py = c[2]; } else if (c[0] === 'C') { for (let t = 0; t <= 1; t += 1 / 48) { const u = 1 - t; add(u * u * u * px + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5], u * u * u * py + 3 * u * u * t * c[2] + 3 * u * t * t * c[4] + t * t * t * c[6]); } px = c[5]; py = c[6]; } }
  return { x0, y0, x1, y1 };
}
const fmt = (v) => String(+v.toFixed(2)).replace(/^-0$/, '0');
const toD = (cmds) => cmds.map((c) => c[0] === 'Z' ? 'Z' : c[0] + c.slice(1).map(fmt).join(' ')).join('');

const badgeSrc = map(pathOf(badgeSvg), { x: (v) => BCROP.x + v / K, y: (v) => BCROP.y + v / K });   // source pixels of the PNG
const glyphSrc = map(pathOf(glyphSvg), { x: (v) => GCROP.x + v / K, y: (v) => GCROP.y + v / K });
const bb = inkBox(badgeSrc), gb = inkBox(glyphSrc);

// ---- the squircle's corner, measured on the traced outline: how far along the top edge it is still straight (within 0.4 px of the top)
function topRun(cmds) { const pts = []; let px = 0, py = 0; for (const c of cmds) { if (c[0] === 'M' || c[0] === 'L') { pts.push([c[1], c[2]]); px = c[1]; py = c[2]; } else if (c[0] === 'C') { for (let t = 1 / 32; t <= 1; t += 1 / 32) { const u = 1 - t; pts.push([u * u * u * px + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5], u * u * u * py + 3 * u * u * t * c[2] + 3 * u * t * t * c[4] + t * t * t * c[6]]); } px = c[5]; py = c[6]; } } const top = pts.filter((p) => p[1] < bb.y0 + 0.4).map((p) => p[0]); return { from: Math.min(...top), to: Math.max(...top) }; }
const run = topRun(badgeSrc), cornerPx = Math.min(run.from - bb.x0, bb.x1 - run.to), badgeW = bb.x1 - bb.x0, badgeH = bb.y1 - bb.y0;

// ---- ink centroid of the glyphs (a pixel average over the thresholded 4x bitmap): the optical centre of the pair
const raw = sh('magick', [T + 'glyphs.pbm', '-depth', '8', 'gray:-']), W4 = GCROP.w * K; let sxm = 0, sym = 0, sm = 0;
for (let i = 0; i < raw.length; i++) if (raw[i] > 127) { sm++; sxm += i % W4; sym += Math.floor(i / W4); }
const cenSrc = { x: GCROP.x + sxm / sm / K, y: GCROP.y + sym / sm / K };

// ---- into the 24 x 24 icon box. The badge's outline sits RIM/2 inside 1..23 so the rim stroke's outer edge is at 1 and 23
const half = RIM / 2, size = 22 - RIM, s = size / badgeW, ox = 12 - (size / 2), oy = 12 - (size * badgeH / badgeW / 2);
const toIcon = { x: (v) => ox + (v - bb.x0) * s, y: (v) => oy + (v - bb.y0) * s };
const bcx = (bb.x0 + bb.x1) / 2, bcy = (bb.y0 + bb.y1) / 2;
const glyphIcon = { x: (v) => 12 + (toIcon.x(v) - 12) * PAIR, y: (v) => 12 + (toIcon.y(v) - 12) * PAIR + DY };   // the pair is scaled about the badge centre
const badgeD = toD(map(badgeSrc, toIcon)), glyphD = toD(map(glyphSrc, glyphIcon));
const out = {
  source: { file: 'reference/apple-tv-reference.png', sha256: sha, size: '1200x630' },
  measured: {
    badgeBoxPx: { x: +bb.x0.toFixed(1), y: +bb.y0.toFixed(1), w: +badgeW.toFixed(1), h: +badgeH.toFixed(1) },
    cornerStraightEndPx: +cornerPx.toFixed(1), cornerStraightEndPercentOfWidth: +(100 * cornerPx / badgeW).toFixed(1),
    glyphBoxPx: { x: +gb.x0.toFixed(1), y: +gb.y0.toFixed(1), w: +(gb.x1 - gb.x0).toFixed(1), h: +(gb.y1 - gb.y0).toFixed(1) },
    glyphWidthPercentOfBadge: +(100 * (gb.x1 - gb.x0) / badgeW).toFixed(1),
    glyphBoxCentreMinusBadgeCentrePx: { x: +(((gb.x0 + gb.x1) / 2) - bcx).toFixed(1), y: +(((gb.y0 + gb.y1) / 2) - bcy).toFixed(1) },
    glyphInkCentroidMinusBadgeCentrePx: { x: +(cenSrc.x - bcx).toFixed(1), y: +(cenSrc.y - bcy).toFixed(1) },
  },
  flags: { pairScale: PAIR, rim: RIM, dy: DY },
  icon: { box: 24, badgeSizeUnits: +(size + RIM).toFixed(2), unitsPerSourcePx: +s.toFixed(5), pairWidthUnits: +((gb.x1 - gb.x0) * s * PAIR).toFixed(2) },
  badge: badgeD, glyphs: glyphD,
};
writeFileSync(HERE + 'appletv-layers.json', JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ measured: out.measured, icon: out.icon, badgeChars: badgeD.length, glyphChars: glyphD.length, curves: { badge: (badgeD.match(/C/g) || []).length, glyphs: (glyphD.match(/C/g) || []).length } }, null, 1));
