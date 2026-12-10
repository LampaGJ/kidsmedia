#!/usr/bin/env node
// @pocTriage: builds the committed Magic runtime (issue #86, magic mode #51): bundles ../cutout (TypeScript, consumed as source) with esbuild into
// web/vendor/magic/ and copies the one MediaPipe wasm variant, its loader and the model beside it, every file named by its content hash so nginx can
// cache it for a year. Deterministic: same inputs, same esbuild, same bytes, same MANIFEST.json (sorted keys, no clock, no random).
//
// Transform (issue #90): MediaPipe tasks-vision posts a usage log to https://odml.pa.googleapis.com/v1/log every 60 s. The build rewrites that one class in a patched
// copy of vision_bundle.mjs (esbuild --alias sends the import there) so it never sends and the URL is not in the output; the rewrite FAILS the build unless its
// pattern matches exactly once, and the finished bundle is then scanned for the hosts. The transform and its pattern are recorded in MANIFEST.json ("transforms").
//
// Usage (run on the Mac, where ../cutout has its node_modules):
//   node tools/build-magic.mjs                  build: writes web/vendor/magic/ and MANIFEST.json, exit 0
//   node tools/build-magic.mjs --check          exit 0 when the manifest matches the inputs and the files on disk, 1 when anything differs, 2 when it cannot run
//   node tools/build-magic.mjs --cutout <dir>   use another checkout of cutout (default ../cutout; env CUTOUT_DIR does the same)
//
// The page does:  const m = await import('/vendor/magic/magic-<hash8>.js');  createLiveVideo({ source: 'camera', assets: m.magicAssets })
// (the file name is in MANIFEST.json, key "entryFile").
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ESBUILD_VERSION = '0.28.2';                         // pinned; recorded in the manifest. cutout's own copy is used only when it is exactly this version, else `npx --yes esbuild@<pin>`
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(REPO, 'web', 'vendor', 'magic');
const MANIFEST = join(OUT, 'MANIFEST.json');
const COMMAND = 'node tools/build-magic.mjs';
const MEDIAPIPE = 'node_modules/@mediapipe/tasks-vision';
// The wasm variant: FilesetResolver.forVisionTasks(base, useModule = false) builds `${base}/vision_wasm_internal.{js,wasm}`; only
// forVisionTasks(base, true) asks for vision_wasm_module_internal.*. cutout calls it with one argument (src/segmenter.ts), so every browser,
// Safari included, loads the plain `internal` pair. The `module_internal` pair is for ES-module workers and is not shipped.
const WASM_VARIANT = 'vision_wasm_internal';
const ESBUILD_ARGS = ['--bundle', '--format=esm', '--platform=browser', '--target=safari16', '--minify', '--charset=utf8', '--legal-comments=eof', '--log-level=warning'];

// The usage logger in tasks-vision 1.3.0 (vision_bundle.mjs, one minified line; the names are the package's own and change with a new release, which is exactly when this must fail loudly).
// Original shape, every identifier captured by [\w$]+ so a rename alone does not break it:
//   constructor(t){this.i=[],this.o=new mh,this.l=t??"",this.h=setInterval(()=>{this.flush()},6e4)}
//   close(){void 0!==this.h&&(clearInterval(this.h),this.h=void 0),this.flush()}
//   flush(t,e){if(this.error)e?.("net-send-failed");else if(0===this.i.length)t?.();else{ ...protobuf...; this.o.send({url:"https://odml.pa.googleapis.com/v1/log",ab:"POST",...,Za:{"x-goog-api-key":this.l}},()=>{t?.()},t=>{...e?.("net-send-failed",t)})}}};
// Replaced from `this.h=setInterval` to the class's closing brace by: no timer; this.error set (the package's own "logging is broken" flag, so its callers (xh: `t.m.error||t.i.push(e)`) stop queueing entries);
// close() does nothing; flush(ok) clears the queue and calls ok, and never sends.
export const USAGE_LOGGER = {
  name: 'neutralise-mediapipe-usage-logger',
  package: '@mediapipe/tasks-vision',
  file: 'vision_bundle.mjs',
  why: 'MediaPipe tasks-vision posts a protobuf usage log (task type, frame counts, timings) to https://odml.pa.googleapis.com/v1/log every 60 s with an x-goog-api-key header; this app must make no third-party request (issue #90)',
  pattern: String.raw`this\.h=setInterval\(\(\)=>\{this\.flush\(\)\},6e4\)\}close\(\)\{[^}]*\}flush\(([\w$]+),([\w$]+)\)\{(?:(?!\bflush\()[\s\S])*?"https:\/\/odml\.pa\.googleapis\.com\/v1\/log"(?:(?!\bflush\()[\s\S])*?net-send-failed",[\w$]+\)\}\)\}\}\}`,
  flags: 'g',
  replacement: 'this.error=Error("usage logging removed")}close(){this.i=[]}flush(<ok>,<fail>){this.i=[],<ok>?.()}}',
  mustNotRemain: ['odml.pa.googleapis.com', 'x-goog-api-key', 'gstatic.com'],
  // Any other googleapis.com host also fails the build; type.googleapis.com/<message> is a protobuf Any type name inside the wasm API's strings, never requested.
  allowedGoogleapisHosts: ['type.googleapis.com'],
};

/** The googleapis.com host names (with their subdomains) found in a text, sorted, no duplicates. */
const googleapisHosts = (text) => [...new Set([...text.matchAll(/[A-Za-z0-9.-]*googleapis\.com/g)].map((m) => m[0]))].sort(cmp);
const disallowedGoogleapis = (text) => googleapisHosts(text).filter((h) => !USAGE_LOGGER.allowedGoogleapisHosts.includes(h));

/** Rewrites the usage logger in the source text of tasks-vision's vision_bundle.mjs. Throws unless the pattern matches exactly once. Pure: same text in, same text out. */
export function neutraliseUsageLogger(text) {
  const re = new RegExp(USAGE_LOGGER.pattern, USAGE_LOGGER.flags);
  const found = [...text.matchAll(re)];
  if (found.length !== 1) throw new Error(`transform ${USAGE_LOGGER.name}: the pattern matched ${found.length} times in ${USAGE_LOGGER.package}/${USAGE_LOGGER.file}, expected exactly 1. A new tasks-vision release has probably changed the logger: read its flush() and update USAGE_LOGGER in tools/build-magic.mjs; do NOT ship the unpatched bundle (it posts to Google every 60 s).`);
  const [m] = found;
  if (m[0].length > 2000 || m[0].split(USAGE_LOGGER.mustNotRemain[0]).length !== 2) throw new Error(`transform ${USAGE_LOGGER.name}: the matched span is ${m[0].length} chars and holds the URL ${m[0].split(USAGE_LOGGER.mustNotRemain[0]).length - 1} times; expected one small span with the URL once`);
  const out = text.slice(0, m.index) + USAGE_LOGGER.replacement.replaceAll('<ok>', m[1]).replaceAll('<fail>', m[2]) + text.slice(m.index + m[0].length);
  const left = [...USAGE_LOGGER.mustNotRemain.filter((h) => out.includes(h)), ...disallowedGoogleapis(out)];
  if (left.length) throw new Error(`transform ${USAGE_LOGGER.name}: the patched source still contains ${left.join(', ')}`);
  return out;
}

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);          // code-unit order: no locale in a manipulation step
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort(cmp).map((k) => [k, sortKeys(v[k])])) : v);
const stringify = (v) => JSON.stringify(sortKeys(v), null, 2) + '\n';
const fail = (code, msg) => { console.error('build-magic: ' + msg); process.exit(code); };

// The tool runs when it is the script node was started with; tests import USAGE_LOGGER and neutraliseUsageLogger from it and nothing runs.
const IS_MAIN = (() => { try { return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } })();
const argv = IS_MAIN ? process.argv.slice(2) : [];
const CHECK = argv.includes('--check');
const ci = argv.indexOf('--cutout');
const cutoutArg = ci >= 0 ? argv[ci + 1] ?? '' : undefined;
const CUTOUT = resolve(cutoutArg ?? (process.env.CUTOUT_DIR || join(REPO, '..', 'cutout')));
for (const a of argv) if (!['--check', '--cutout'].includes(a) && a !== cutoutArg) fail(2, `unknown argument ${a}`);
if (IS_MAIN && !existsSync(join(CUTOUT, 'src', 'index.ts'))) fail(2, `no cutout source at ${CUTOUT} (clone it next to this repo, then: cd ../cutout && npm ci)`);
if (IS_MAIN && !existsSync(join(CUTOUT, MEDIAPIPE, 'wasm', WASM_VARIANT + '.wasm'))) fail(2, `no node_modules in ${CUTOUT}: run (cd ${CUTOUT} && npm ci)`);

function run(file, args, opts = {}) {
  const r = spawnSync(file, args, { maxBuffer: 256 * 1024 * 1024, ...opts });
  if (r.error) throw r.error;
  return r;
}

/** The esbuild command: cutout's own binary when it is exactly the pinned version, else npx at the pin. */
function esbuildCommand() {
  const own = join(CUTOUT, 'node_modules', '.bin', 'esbuild');
  if (existsSync(own) && process.env.BUILD_MAGIC_NPX !== '1') {      // BUILD_MAGIC_NPX=1 forces the npx route, to prove it gives the same bytes
    const v = run(own, ['--version']).stdout?.toString().trim();
    if (v === ESBUILD_VERSION) return [own];
  }
  return ['npx', '--yes', `esbuild@${ESBUILD_VERSION}`];
}

/** Everything the build produces, in memory: { files: Map<relative path, Buffer>, manifest }. Writes nothing under the repo. */
function plan() {
  const real = realpathSync(CUTOUT);
  const nm = realpathSync(join(CUTOUT, 'node_modules'));
  const inputs = {};                                          // key (path relative to cutout) -> sha256
  const read = (abs, key) => { const b = readFileSync(abs); inputs[key] = sha256(b); return b; };

  // The model: found where cutout-setup put it (or its store), accepted only when it is the file models.manifest.json describes.
  const mm = JSON.parse(readFileSync(join(CUTOUT, 'models.manifest.json'), 'utf8')).models.find((m) => m.file === 'selfie_segmenter.tflite');
  if (!mm) fail(1, 'models.manifest.json has no selfie_segmenter.tflite');
  const modelAt = [join(CUTOUT, 'public', 'models', mm.file), join(mm.store, mm.file), join(CUTOUT, '.cache', 'models', mm.file)].find(existsSync);
  if (!modelAt) fail(1, `the model ${mm.file} is not in cutout/public/models, ${mm.store} or cutout/.cache/models: run cutout-setup`);
  const model = read(modelAt, 'model/' + mm.file);
  if (sha256(model) !== mm.sha256 || model.length !== mm.bytes) fail(1, `${modelAt} does not match models.manifest.json (sha256 ${sha256(model)}, ${model.length} bytes)`);

  // The wasm pair and the licence, straight from the package that the JavaScript below comes from, so they always match it.
  const wasm = read(join(CUTOUT, MEDIAPIPE, 'wasm', WASM_VARIANT + '.wasm'), `${MEDIAPIPE}/wasm/${WASM_VARIANT}.wasm`);
  const loader = read(join(CUTOUT, MEDIAPIPE, 'wasm', WASM_VARIANT + '.js'), `${MEDIAPIPE}/wasm/${WASM_VARIANT}.js`);
  const licence = read(join(CUTOUT, MEDIAPIPE, 'LICENSE'), `${MEDIAPIPE}/LICENSE`);
  read(join(CUTOUT, 'models.manifest.json'), 'models.manifest.json');

  // Names carry the content hash (the first 8 hex of the sha256), so a changed file is a new URL and the old one may be cached for a year.
  const wasmDir = 'wasm-' + sha256(Buffer.concat([loader, wasm])).slice(0, 8);
  const modelFile = 'selfie_segmenter-' + sha256(model).slice(0, 8) + '.tflite';
  const files = new Map([[`${wasmDir}/${WASM_VARIANT}.js`, loader], [`${wasmDir}/${WASM_VARIANT}.wasm`, wasm], [modelFile, model], ['LICENSE-mediapipe-tasks-vision.txt', licence]]);

  // The one entry module: everything cutout exports, its opt-in controls, and the two asset addresses of THIS build (relative to the module itself).
  const entryLines = (root) => [
    `export * from ${JSON.stringify(root + '/src/index.ts')};`,
    `export { attachControls, persistenceActions } from ${JSON.stringify(root + '/src/controls/index.ts')};`,
    'export const magicAssets = Object.freeze({',
    `  wasm: new URL(${JSON.stringify('./' + wasmDir)}, import.meta.url).href,`,
    `  model: new URL(${JSON.stringify('./' + modelFile)}, import.meta.url).href,`,
    '});',
  ];
  // The transform (issue #90): the package's own file is read and hashed as an input, the patched text goes to a temp file, and esbuild is told to resolve the package there.
  const tvKey = `node_modules/${USAGE_LOGGER.package}/${USAGE_LOGGER.file}`;
  const tvOriginal = read(join(nm, USAGE_LOGGER.package, USAGE_LOGGER.file), tvKey);
  let tvPatched;
  try { tvPatched = neutraliseUsageLogger(tvOriginal.toString('utf8')); } catch (e) { fail(1, e.message); }
  const tmp = mkdtempSync(join(tmpdir(), 'build-magic-'));
  let js, meta;
  try {
    const entry = join(tmp, 'entry.mjs');
    writeFileSync(entry, entryLines(real).join('\n') + '\n');
    const patched = join(tmp, 'tasks-vision.patched.mjs');
    writeFileSync(patched, tvPatched);
    const [bin, ...pre] = esbuildCommand();
    const r = run(bin, [...pre, entry, ...ESBUILD_ARGS, `--alias:${USAGE_LOGGER.package}=${patched}`, `--outfile=${join(tmp, 'out.js')}`, `--metafile=${join(tmp, 'meta.json')}`], { cwd: real });
    if (r.status !== 0) fail(1, `esbuild failed (${r.status}): ${r.stderr}`);
    js = readFileSync(join(tmp, 'out.js'));
    meta = JSON.parse(readFileSync(join(tmp, 'meta.json'), 'utf8'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  // Every file esbuild read becomes an input with its hash; the entry (in the temp folder) is described by the manifest's "entry" lines instead.
  const packages = {};
  for (const key of Object.keys(meta.inputs)) {
    const abs = resolve(real, key);
    let rel = null;
    if (abs.startsWith(nm + sep)) rel = 'node_modules/' + relative(nm, abs).split(sep).join('/');
    else if (abs.startsWith(real + sep)) rel = relative(real, abs).split(sep).join('/');
    if (!rel) continue;
    read(abs, rel);
    const m = /^node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(rel);
    if (m) packages[m[1]] = JSON.parse(readFileSync(join(nm, m[1], 'package.json'), 'utf8')).version;
  }
  packages[USAGE_LOGGER.package] = JSON.parse(readFileSync(join(nm, USAGE_LOGGER.package, 'package.json'), 'utf8')).version;   // its input is the patched temp file above, so the loop did not see it
  // The finished bundle is scanned: the transform can match and still leave the host in another place (a second copy, a string table).
  const leftover = [...USAGE_LOGGER.mustNotRemain.filter((h) => js.includes(h)), ...disallowedGoogleapis(js.toString('utf8'))];
  if (leftover.length) fail(1, `the bundle still contains ${leftover.join(', ')} after ${USAGE_LOGGER.name}: it would post to a third party`);
  const out = Object.values(meta.outputs)[0];
  const jsFile = 'magic-' + sha256(js).slice(0, 8) + '.js';
  files.set(jsFile, js);

  const outputs = {};
  for (const [name, buf] of files) outputs[name] = { bytes: buf.length, sha256: sha256(buf) };
  const inputsSha256 = sha256(Object.keys(inputs).sort(cmp).map((k) => `${k}\0${inputs[k]}\n`).join(''));
  const outputsSha256 = sha256(Object.keys(outputs).sort(cmp).map((k) => `${k}\0${outputs[k].sha256}\n`).join(''));
  const git = (...a) => run('git', ['-C', real, ...a]).stdout?.toString().trim() ?? '';
  const manifest = {
    schema: 1,
    purpose: 'The committed Magic runtime (issue #86): cutout bundled for the browser, plus the MediaPipe wasm, loader and model it loads. Rebuild with the command below; check with --check.',
    command: COMMAND,
    check: COMMAND + ' --check',
    toolSha256: sha256(readFileSync(fileURLToPath(import.meta.url))),
    esbuild: { version: ESBUILD_VERSION, args: ESBUILD_ARGS, alias: `--alias:${USAGE_LOGGER.package}=<the patched copy of ${tvKey}>` },
    entry: entryLines('<cutout>'),
    entryFile: jsFile,
    exports: [...(out.exports ?? [])].sort(cmp),
    cutout: { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain', '--untracked-files=no', '--', 'src', 'bin', 'package.json', 'package-lock.json', 'models.manifest.json') !== '' },
    packages,
    mediapipe: { wasmVariant: WASM_VARIANT, assetDir: wasmDir, modelFile, whyThisVariant: 'FilesetResolver.forVisionTasks(base, useModule = false) loads ' + WASM_VARIANT + '.{js,wasm}; cutout passes no second argument (src/segmenter.ts), so Safari loads it too' },
    model: { id: mm.id, sha256: mm.sha256, bytes: mm.bytes },
    // { path: { sha256 } } and not { path: sha256 }: a bare `<name>api.js": "<hex>"` line reads as an API key to gitleaks, which refuses the commit
    inputs: Object.fromEntries(Object.entries(inputs).map(([k, h]) => [k, { sha256: h }])),
    inputsSha256,
    outputs,
    outputsSha256,
    // What the build changed in a dependency, and how it proves the change applied (issue #90). pattern is a JavaScript RegExp source (flags "g"); the build fails unless it matches the input exactly once.
    transforms: [{
      name: USAGE_LOGGER.name, input: tvKey, inputSha256: inputs[tvKey], patchedSha256: sha256(tvPatched), matches: 1, why: USAGE_LOGGER.why,
      pattern: USAGE_LOGGER.pattern, flags: USAGE_LOGGER.flags, replacement: USAGE_LOGGER.replacement, outputMustNotContain: USAGE_LOGGER.mustNotRemain, outputGoogleapisHostsAllowed: USAGE_LOGGER.allowedGoogleapisHosts,
    }],
  };
  return { files, manifest };
}

/** The manifest without what is only provenance: a moved cutout commit with identical input hashes is not a difference. */
const comparable = (m) => stringify({ ...m, cutout: undefined });

function walk(dir, base = dir) {
  const found = [];
  for (const name of readdirSync(dir).sort(cmp)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) found.push(...walk(p, base));
    else found.push(relative(base, p).split(sep).join('/'));
  }
  return found;
}

function build() {
  const { files, manifest } = plan();
  mkdirSync(OUT, { recursive: true });
  const keep = new Set([...files.keys(), 'MANIFEST.json']);
  for (const f of walk(OUT)) if (!keep.has(f)) rmSync(join(OUT, f));
  for (const d of readdirSync(OUT)) { const p = join(OUT, d); if (statSync(p).isDirectory() && readdirSync(p).length === 0) rmdirSync(p); }
  for (const [name, buf] of files) {
    const p = join(OUT, name);
    mkdirSync(dirname(p), { recursive: true });
    if (!existsSync(p) || sha256(readFileSync(p)) !== sha256(buf)) writeFileSync(p, buf);
  }
  writeFileSync(MANIFEST, stringify(manifest));
  console.log(`build-magic: wrote ${files.size} files and MANIFEST.json to ${relative(REPO, OUT)}/ (cutout ${manifest.cutout.commit.slice(0, 7)}${manifest.cutout.dirty ? ' +dirty' : ''}, esbuild ${ESBUILD_VERSION})`);
  for (const [name, o] of Object.entries(manifest.outputs)) console.log(`  ${String(o.bytes).padStart(9)}  ${o.sha256.slice(0, 12)}  ${name}`);
}

function check() {
  const problems = [];
  if (!existsSync(MANIFEST)) fail(1, 'web/vendor/magic/MANIFEST.json is missing: run ' + COMMAND);
  const disk = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  // 1. The output files on disk are exactly the manifest's list, each with its recorded size and sha256.
  for (const [name, o] of Object.entries(disk.outputs)) {
    const p = join(OUT, name);
    if (!existsSync(p)) { problems.push(`output missing: ${name}`); continue; }
    const b = readFileSync(p);
    if (b.length !== o.bytes) problems.push(`output size differs: ${name} (${b.length}, manifest ${o.bytes})`);
    if (sha256(b) !== o.sha256) problems.push(`output sha256 differs: ${name}`);
  }
  for (const f of walk(OUT)) if (f !== 'MANIFEST.json' && !(f in disk.outputs)) problems.push(`output not in the manifest: ${f}`);
  // 2. The inputs in cutout are the ones the manifest recorded (the model sits in cutout/public or its store, so it is read through plan() below).
  for (const [key, h] of Object.entries(disk.inputs)) {
    if (key.startsWith('model/')) continue;
    const p = join(CUTOUT, key);
    if (!existsSync(p)) problems.push(`input missing: ${key}`);
    else if (sha256(readFileSync(p)) !== h.sha256) problems.push(`input differs: ${key}`);
  }
  // 3. A rebuild in memory gives the manifest that is committed (catches a new import, another esbuild, a changed script, a changed model).
  if (problems.length === 0) {
    const { manifest } = plan();
    if (comparable(manifest) !== comparable(disk)) {
      const a = JSON.parse(comparable(manifest)), b = JSON.parse(comparable(disk));
      const differing = Object.keys({ ...a, ...b }).filter((k) => stringify(a[k]) !== stringify(b[k]));
      problems.push(`a rebuild differs from MANIFEST.json in: ${differing.join(', ')}`);
    }
    if (manifest.cutout.commit !== disk.cutout.commit) console.warn(`build-magic: note: cutout is at ${manifest.cutout.commit.slice(0, 7)}, the manifest was built at ${disk.cutout.commit.slice(0, 7)}; the input hashes are identical, so this is not a difference`);
  }
  if (problems.length) { for (const p of problems) console.error('DIFFERS: ' + p); console.error(`build-magic --check: ${problems.length} difference(s); run ${COMMAND}`); process.exit(1); }
  console.log(`build-magic --check: OK (${Object.keys(disk.inputs).length} inputs, ${Object.keys(disk.outputs).length} outputs, ${disk.entryFile})`);
}

if (IS_MAIN) { if (CHECK) check(); else build(); }
