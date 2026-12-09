---
type: analysis
status: draft
related: [claudedocs/research/2026-12-09-magic-mode/facts.json, claudedocs/research/2026-12-09-magic-mode/controls-table.md, docs/web-ui.md, web/app.js]
review_by: 2027-01-09
purpose: Research and implementation plan for issue #51, a "magic" player mode that overlays the cutout live camera cut-out on the playing video.
summary: Use plain video with no controls attribute and our own large controls; bring cutout in as an esbuild-built, committed module in web/vendor/magic/; hls.js is not needed; do not use native fullscreen in magic mode.
---

# Magic mode: research and plan (issue #51)

**What this answers:** how to play the chosen video with no native controls, put the live cut-out of the child on top, and put big play/pause controls on top of that, in the KidsMedia web app on an iPad or iPhone.

## TL;DR

- **Use a plain `<video playsinline>` with no `controls` attribute and our own control layer.** hls.js is not needed for this. It is a streaming engine that wants HLS playlists and segments. Our files are plain MP4. It would not hide the native controls any better than leaving the `controls` attribute off (this last point is my reasoning, not a sourced claim).
- **The one real reason to add hls.js later is adaptive quality on weak Wi-Fi.** That would also mean cutting every movie into segments on the Pi's USB drive. Not worth it for this feature.
- **Do not use any native fullscreen in magic mode.** The native route takes the video above everything and hides the overlays. iPhone Safari has no fullscreen for anything except a video, per WebKit's own tracker. Use the fixed full-viewport box that `body.playing` already gives, which is also full screen in an installed home-screen app.
- **Bring cutout in with a small esbuild script that writes a committed folder `web/vendor/magic/`** (JS, model, wasm). Then `deploy.sh` needs no change, because it already copies the whole repo, and a clean-worktree deploy does not need `../cutout`. The hazard is repo size: the wasm is large (size not measured here).
- **Controls: hand-written layer first (about 100 lines), Media Chrome as the fallback.** Reason: three big buttons, no extra download over slow Wi-Fi, and our touch guards and sounds already apply.
- **Biggest unknown: speed on an iPad.** cutout has never been measured in Safari or on an iPad (cutout README.md:87). The first task is a spike that measures it.

## Findings

### Question and sub-claims

I restate the question in one sentence: how should KidsMedia add a "magic" player mode that plays the video with no native controls, overlays the cutout camera cut-out, and puts custom controls on top?

Sub-claims that need sourcing:
1. sub-claim 1: how cutout reaches web/ without a bundler
2. sub-claim 2: hls.js is not needed for plain MP4 playback
3. sub-claim 3: iOS can run the overlay design and camera with video
4. sub-claim 4: which controls option fits this app
5. sub-claim 5: stacking and interaction design follows docs/web-ui.md
6. sub-claim 6: a plan of tasks sized for one subagent

### Local facts (file and line; these are our own files, read this run)

L1. `deploy.sh` copies the whole repo to `/opt/kidsmedia` with `rsync -a --delete` (docs/web-ui.md:543-545). It refuses to run while the overlay is on (docs/web-ui.md:555). A committed `web/vendor/magic/` therefore deploys with no script change.
L2. nginx serves `/` with revalidation on every load (docs/web-ui.md:564), supports Range for `/media/` (docs/web-ui.md:568), uses `sendfile_max_chunk 512k` so one transfer cannot starve the single core, and gzips only JSON, JS, CSS and SVG (docs/web-ui.md:572-574). So a `.wasm` is served uncompressed today.
L3. cutout points at its files with `createLiveVideo({ source: 'camera', assets: { wasm: '/mediapipe/wasm', model: '/models/selfie_segmenter.tflite' } })` (cutout README.md:45-49). The defaults are `mediapipe/wasm` and `models/selfie_segmenter.tflite` beside the page (cutout src/index.ts:97-98).
L4. cutout needs a secure origin (cutout README.md:41), shares one camera and one model run across sinks (README.md:37), never rejects `whenReady()` and falls back to a drawn poster silhouette (README.md:38). `source: 'poster'` never opens the camera (README.md:39).
L5. cutout is TypeScript source consumed as `file:../cutout` and bundled by the consumer's tool; it has no build step of its own (cutout README.md:5, 9-13). `npm ci --omit=dev` in `../cutout` installs `@mediapipe/tasks-vision` (README.md:18).
L6. `cutout-setup` copies the model from a store folder, which is `/Volumes/Models/mediapipe/selfie_segmenter` on this Mac when that volume is mounted, else `.cache/models/` in the project (cutout bin/setup.mjs:25-31; README.md:51). It checks sha256 and size and exits 1 on a mismatch (bin/setup.mjs:50-53). It copies the whole `wasm/` folder (bin/setup.mjs:62-68). Hazard: a build on a Mac without the volume mounted silently uses a different store folder, and a clean worktree has no `../cutout/node_modules`.
L7. cutout's own measurements: 30 fps and 1.3 ms per frame on an M4 Max in Chromium; about 2 ms per frame on an A18 Pro in Chrome; 4 fps when the mask is read back to the CPU instead of the GPU path (cutout README.md:80-83). **Not measured in Safari or on an iPad** (cutout README.md:87).
L8. cutout opens the camera in `navigator.mediaDevices.getUserMedia` at src/index.ts:84 and paces itself with `requestVideoFrameCallback` (src/index.ts:79, 103). I did not read the constraints object, so whether it asks for `audio: false` and the front camera is a gap.
L9. A search of `cutout/src` for "mirror" returned no match, so the front-camera mirror is not done by cutout; magic mode must mirror in CSS or in the canvas draw.
L10. The player today creates `<video controls playsinline=...>` (web/app.js:387). `enterFullscreen(video)` asks the video itself for fullscreen on every start path (web/app.js:359-365, 442-444). Magic mode must skip this call, because the native route hides every overlay.
L11. iPhone gets no `playsinline` on purpose, so that iPhone Safari plays full screen inside the tap (web/lib.js:350-352; docs/web-ui.md:784-785). **Magic mode must always set `playsinline`**, or iPhone plays the video natively full screen and hides the cut-out and controls.
L12. The page under the player is locked with `body.playing` set to `position: fixed` (web/app.js:366-373; docs/web-ui.md:802-803). The player already has its own close button (64 px) and a one-line title row above the stage (web/app.js:433-435; docs/web-ui.md:796-801).
L13. AirPlay (#34) uses a separate hidden `<video class="airv">` and calls `webkitShowPlaybackTargetPicker()` inside a tap (web/app.js:491, 501, 519). It does not depend on the visible video's `controls`, so turning controls off does not remove it (my reading of those lines; not tested on a device).
L14. Stacking rules to obey: take every z-index from the `:root` token scale (docs/web-ui.md:684-686); apply a safe-area inset once (docs/web-ui.md:689-691); the media element carries its radius and the box has `isolation: isolate` (docs/web-ui.md:677-679); no transform, filter, opacity or will-change on `#home`, `.page`, `.player` or `.pstage` (docs/web-ui.md:921).
L15. The #37 touch guards apply to every element: `touch-action: pan-x pan-y`, gesture events cancelled, `-webkit-touch-callout: none`, `user-select: none`, and `contextmenu`, `selectstart` and `dragstart` cancelled (docs/web-ui.md:1041, 1044). A new control layer inherits them if it uses normal elements in the page. Guided Access is the real lock for system gestures (docs/web-ui.md:1037).
L16. Precedent for a gated feature: tilt, shake and random play sit behind a grown-ups switch (git commit b3eafd2, "feat(web): tilt, shake and random play behind a grown-ups switch (5.19.0)", from the session's git log).

### Sourced findings

- hls.js (17,087 stars, last push 2026-12-09), video.js (40,304 stars, 2026-12-09), Plyr (29,961 stars, MIT, 2026-12-01), MediaElement.js (8,297 stars, MIT, 2026-11-30), Shaka Player (8,294 stars, Apache-2.0, 2026-12-09), dash.js (5,557 stars, 2026-12-09), Vidstack (3,732 stars, MIT, 2026-10-07) and Media Chrome (2,774 stars, MIT, 2026-11-12) are all active and none is archived; GitHub reports NOASSERTION (licence not detected) for video.js, hls.js and dash.js. [sub-claim 4: which controls option fits this app] https://api.github.com/search/repositories?q=repo:muxinc/media-chrome+repo:vidstack/player+repo:sampotts/plyr+repo:videojs/video.js+repo:shaka-project/shaka-player+repo:mediaelement/mediaelement+repo:video-dev/hls.js+repo:Dash-Industry-Forum/dash.js&per_page=20
- The hls.js README says it only works in browsers with Media Source Extensions for `video/MP4` input, and that it uses Managed Media Source "where MSE is not available (Safari on iOS 17.1+)", supported since hls.js 1.5.0. [sub-claim 2: hls.js is not needed for plain MP4 playback] https://raw.githubusercontent.com/video-dev/hls.js/master/README.md
- The same README says hls.js plays VOD, Live and Low-Latency HLS made of fMP4, MPEG-2 TS or packed-audio segments (paraphrased from a page summary), its embed example passes an `.m3u8` playlist to `loadSource()`, it offers auto and manual quality switching, it says Safari has built-in HLS through a plain video source URL, and it states the Apache 2.0 licence. So hls.js needs segmenting and playlists that our progressive MP4 files do not have. [sub-claim 2: hls.js is not needed for plain MP4 playback] https://raw.githubusercontent.com/video-dev/hls.js/master/README.md
- WebKit's tracker bug 206854 "Add Fullscreen API to iOS" is still NEW as of its last change on 2026-10-30; the reporter says iPadOS keeps prefixed support and iPhone has none, and a commenter on 2026-06-08 reads the WWDC26 Safari 27 beta notes as still having nothing for element fullscreen on iPhone (the commenter's reading, not Apple's text). [sub-claim 3: iOS can run the overlay design and camera with video] https://bugs.webkit.org/show_bug.cgi?id=206854
- WebKit bug 310661, filed 2026-03-24 against Safari 26 and iOS 26 and closed as a duplicate of 206854, says "Only video elements can be taken full screen on iPhones." [sub-claim 3: iOS can run the overlay design and camera with video] https://bugs.webkit.org/show_bug.cgi?id=310661
- WebKit bug 221754 (iOS 14, still NEW, last modified 2021-04-28) reports that live playback becomes jerky while microphone capture is active, and the reporter wrote "Problem does not occur with camera-only capture." Magic mode asks for video only, which is the safe case, but no source shows this holds on iOS 18 to 26. [sub-claim 3: iOS can run the overlay design and camera with video] https://bugs.webkit.org/show_bug.cgi?id=221754
- MediaPipe's docs describe the selfie segmenter as 256 x 256 (square) or 144 x 256 (landscape), float16, with VIDEO mode for decoded frames and live camera streams, and publish a Pixel 6 benchmark of about 35 ms per frame on GPU for the square model (35.15 ms GPU, 33.46 ms CPU). That is an Android phone, not an iPad. [sub-claim 3: iOS can run the overlay design and camera with video] https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter/web_js
- The Media Chrome README describes "Fully customizable media player controls using web components (native custom elements)", compatible with `<video>` and `<audio>`, usable with any JavaScript framework; it gives no bundle size and does not describe fullscreen or browser support. [sub-claim 4: which controls option fits this app] https://raw.githubusercontent.com/muxinc/media-chrome/main/README.md
- unverified: the gzip size of every controls library (Media Chrome, Vidstack, Plyr, Video.js, Shaka UI, MediaElement.js); no bundlephobia or repo figure was fetched within the budget. The table has estimates only. [sub-claim 4: which controls option fits this app]
- unverified: the byte sizes of the MediaPipe wasm runtime and of the esbuild bundle of cutout plus `@mediapipe/tasks-vision`. My estimate, from memory, is a runtime of about 10 MB per wasm variant and a few hundred KB of JavaScript; measure it in task 1 before trusting it. [sub-claim 1: how cutout reaches web/ without a bundler]
- unverified: iPad Safari MSE support before iPadOS 17.1 (from memory, iPad had MSE and iPhone did not); only the iOS 17.1 ManagedMediaSource fact is sourced. [sub-claim 2: hls.js is not needed for plain MP4 playback]
- unverified: Media Session lock-screen controls, autoplay and user-gesture rules, the camera permission prompt in an installed home-screen app, the camera indicator dot, orientation lock on iOS (my memory says Safari does not support the Screen Orientation lock), and whether getUserMedia interrupts the audio of a playing video on current iOS. No primary source was fetched for any of these. [sub-claim 3: iOS can run the overlay design and camera with video]

### Answer to question 1: integration (sub-claim 1)

Options compared (judgement, built on L1 to L6):
(a) esbuild build step that outputs into `web/`. Fits the owner's stack table (esbuild, tsx). esbuild bundles TypeScript with no config, so Vite is not needed. Output: one lazy-loaded ES module, imported with `import('/vendor/magic/magic.js')` only when the child taps Magic, so non-magic users pay nothing.
(b) Vendoring a prebuilt module by hand. This is option (a) without the script, so it breaks the owner's rule that hand-made data is illegal and every build step is a committed, replayable script.
(c) Load cutout and `@mediapipe/tasks-vision` from a CDN. Rejected: the Pi must serve everything, the home network may have no internet, and cutout's own claim is a static host with no other origin (cutout README.md:85).

**Recommendation: (a), with the built output committed.** A script `tools/build-magic.mjs` (esbuild, run on the Mac, input `../cutout/src/index.ts`) writes `web/vendor/magic/magic.js`, `selfie_segmenter.tflite` and the one wasm variant that Safari loads. It records `{inputHash, codeCommit, outputHash}` in a small JSON beside it (owner's replay doctrine). Because the output is committed, `deploy.sh` and the clean-worktree deploy recipe need no change (L1), and no deploy depends on `../cutout` or on `/Volumes/Models` being mounted (L6). The model's sha256 is checked against `../cutout/models.manifest.json`, so the script exits 1 on a mismatch, as `cutout-setup` does. In the page, `createLiveVideo({ source: 'camera', assets: { wasm: '/vendor/magic/wasm', model: '/vendor/magic/selfie_segmenter.tflite' } })` points at the files (L3).
Changes needed on nginx (a recommendation, to check in task 3): add `application/wasm` to the gzip types, because gzip is off for wasm today (L2); give `/vendor/magic/` a long `Cache-Control` with `immutable`, using a hashed file name, because `/` revalidates every load (L2); confirm `.wasm` is served with the `application/wasm` type.
First-load cost on the Pi: the wasm dominates. At the estimated 10 MB, slow single-band Wi-Fi would take well over a minute (estimate; the real rate of the Pi's Wi-Fi was not measured). After that the browser cache holds it. So load it **once at the grown-ups switch or the first Magic tap, with a progress ring**, never at app start.
Hazards: repo size from a committed binary (a one-time cost, measure it); a clean worktree needs the committed output (so it works); `sendfile_max_chunk 512k` keeps video playback fair while the wasm downloads (L2).

### Answer to question 2: is hls.js needed? (sub-claim 2)

**No. Use plain `<video playsinline>` without the `controls` attribute and our own controls.** Evidence: hls.js plays HLS segments and playlists and needs MSE or, on iOS 17.1 and later, Managed Media Source (hls.js README, cited above). Our library is progressive MP4 with Range requests, which Safari plays natively. Shaka Player and dash.js are the same kind of engine for DASH (their repos are listed in the first sourced finding; their feature lists were not fetched). They add adaptive bitrate and cost JavaScript on the client, and they require packaging every file into segments on the Pi's USB drive (my reasoning). None of them changes how the native controls are hidden: that is the `controls` attribute of the element, which these engines do not touch (my reasoning, not sourced). **The one real reason to add one later is adaptive quality on weak Wi-Fi**, and even that can be solved more simply by keeping 720p files. Skip it.

### Answer to question 3: iOS constraints (sub-claim 3)

1. **Do not enter native fullscreen.** On iPhone the only element that can go fullscreen is a video (WebKit bugs 310661 and 206854, cited above), and a fullscreen video hides every overlay. So magic mode draws its own "full screen": a fixed `100dvh` box (the existing `body.playing`, L12). In an installed home-screen app the display is already standalone, so the page is full screen with the status bar. On iPad the Element Fullscreen API on a container may exist (bug 206854 says iPadOS keeps prefixed support), but it is not needed and is skipped.
2. **Always set `playsinline`** in magic mode (L11), or iPhone takes the video full screen.
3. **No native controls to fight.** Without the `controls` attribute Safari shows no native bar. AirPlay (#34) keeps working because it uses the hidden `airv` element and a tap (L13). Picture in Picture and the lock-screen controls are unverified; set `disablePictureInPicture` on the element in magic mode so a PiP window cannot hide the overlay (an engineering choice, to test on the iPad).
4. **Camera while video plays.** Ask for the front camera, video only, no audio. The one cited bug (221754) shows trouble with microphone capture, not with camera-only capture. Whether iOS 26 interrupts the video's audio when the camera starts is unverified, so task 2 on a real iPad must test it.
5. **Camera permission in a home-screen app, the indicator dot, orientation lock, Media Session** are unverified (see the Findings list). Plan to read the real behaviour on the iPad in task 2.
6. **Performance budget.** The only sourced numbers are the Pixel 6 benchmark (about 35 ms per frame for the model alone) and cutout's own Mac and A18 Pro numbers (1.3 to 2 ms per frame, GPU path). Budget for the iPad (an estimate to confirm): keep the page at the video's frame rate; run the segmenter at 15 fps if the page drops below 24 fps; do not let a GPU path fail into the CPU readback path (4 fps in L7). Fallbacks in order: lower the video resolution, lower the segmenter rate, then `source: 'poster'` (the drawn silhouette, L4).

### Answer to question 4: controls options (sub-claim 4)

The full table is in `controls-table.md` (kept out of this page so this report stays table-free). Stars, licence and last push are from the GitHub API fetch above; sizes are estimates.

**Primary: a hand-written control layer, about 100 to 150 lines.** One `<button>` for play and pause, a thick `<input type="range">` for seeking, a back X, wired to `play`, `pause`, `timeupdate`, `durationchange` and `seeking`. Accessibility: `aria-label` on each button, `aria-pressed` for play, `aria-valuetext` on the range ("1 minute 5 seconds of 20 minutes"), a 64 px or larger touch target (docs/web-ui.md:41 uses 64 px), a `:focus-visible` ring, and `prefers-reduced-motion` turns off the fade. Reason: three controls; no download over slow Wi-Fi; the #37 guards (L15), the sounds and the z-index tokens already apply (L14); the existing player page has its own X and title row (L12).
Doctrine line (the owner's "frameworks over custom code" step 3): searched the eight projects in the table; Media Chrome covers the wiring but not the look, which is the larger part of this app's controls; rolling our own, as a thin layer over the media element events.
**Fallback: Media Chrome (2,774 stars, MIT, no framework needed).** It is the best fit if the scope grows (captions, speed): web components with CSS styling, no framework. Trade-off: one more file to vendor and style through shadow DOM, with its size not measured here.
Not recommended: Video.js, Plyr, Shaka UI and MediaElement.js each wrap the video in their own shell, which fights the existing player page and its canvas stack (my judgement from their design, not tested); Vidstack is more than we need.

### Answer to question 5: stacking and interaction design (sub-claim 5)

Layer order inside `.pstage`, bottom to top, all inside the existing `isolation: isolate` box (L14):
1. `video` (no `controls`, `playsinline`, `disablePictureInPicture`).
2. `canvas.cutout` (alpha, `pointer-events: none`). Anchored to the bottom edge, centred, about 45 percent of the stage height, fitted with `data-vs-fit="contain"`, so the child looks like a figure standing at the foot of the screen. Mirrored (the camera shows a mirror image, L9) by a `scaleX(-1)` on this leaf canvas only; no page container gets a transform (L14).
3. `.mtap` (a full-size, transparent tap area under the controls: a tap on it shows or hides the controls).
4. `.mctl` (the controls: a big round play and pause in the middle, a thick seek bar low, the existing X on top).
5. Camera badge (always visible while the camera is on: a clear camera glyph with the words "Magic is on" and a big Off button).

z-index: new tokens `--z-magic-cut`, `--z-magic-tap`, `--z-magic-ctl` added next to `--z-player` in `:root` (docs/web-ui.md:684-686), never a literal. Safe area: apply each inset once, at the controls' own container (docs/web-ui.md:689-691). Controls auto-hide after 3 seconds of playing (a default I chose; paused means always shown). The #37 guards apply to the new nodes automatically (L15). Cut-out size and position are not user-adjustable in version one.
**Privacy design (child-safe):** the camera starts only after a tap on Magic (never on its own); nothing is recorded or sent; frames stay in the page (cutout README.md:3). It is verified by four checks: (1) Safari's Network tab shows no request with camera data during a 5-minute session; (2) after closing the player, every track of the stream has `readyState === 'ended'` and the camera dot is gone; (3) the stream also stops on `visibilitychange` to hidden and on `pagehide`; (4) a code search shows no `fetch`, `sendBeacon` or `MediaRecorder` in the magic module. Whether cutout exposes a stop and dispose call is a gap (cutout src/types.ts:35 onward was not read).
**Where it starts:** a Magic button beside Play and AirPlay on the movie page and on episode cards, **shown only when a grown-up has switched Magic on** in #grownups (the same pattern as L16), because a camera on a child's device is a grown-up decision.

### Plan: tasks sized for one subagent each (sub-claim 6)

Check commands to name first: `node --test tests/` for the pure functions (whatever the repo's test command is; confirm in task 4), `node tools/build-magic.mjs --check` (exit code), Safari responsive design mode on the Mac, and the real iPad at https://kidsmedia.local.

1. **Spike A: cutout on Mac Safari.** Files: none in the repo (a throwaway page under `claudedocs/research/2026-12-09-magic-mode/spike/`). Run cutout's demo (`npm run dev`, cutout README.md:58-59) over https on localhost in Safari. Accept: `live.stats.path` is `gpu`, `mode` is `live`, `stats.error` empty. Real iPad only: the permission prompt. Risk: Safari has never been measured (L7).
2. **Spike B: fps and CPU with 1080p video.** Same throwaway page plus a 1080p H.264 file. Accept: page fps, `stats.lastMs`, and Safari Web Inspector CPU numbers written into `claudedocs/research/2026-12-09-magic-mode/spike-results.md`, on the Mac, then at https://kidsmedia.local on the iPad. Real iPad only: thermal throttling, the audio-while-camera test, the camera dot, the home-screen app prompt. Risk: the GPU path failing into readback.
3. **Build script and nginx.** Files: `tools/build-magic.mjs`, `web/vendor/magic/*`, `rootfs/etc/nginx/sites-available/kidsmedia` (gzip wasm, long cache for `/vendor/magic/`), deploy docs. Accept: build exits 0 and `--check` exits 1 on a changed input; `curl -I` shows `application/wasm`, gzip and the cache header; measured bytes written into `facts.json`. Risk: the repo grows by the wasm size.
4. **Pure functions in `web/lib.js`.** `magicEnabled(state)`, `controlsVisible(lastTouchMs, nowMs, playing)`, `seekFromPointer(x, rect, duration)`, `cutoutBox(stageW, stageH)`, `formatClock(seconds)`. Tests added to `tests/lib.test.mjs`. Accept: all pass; a z-index literal in the new CSS fails the existing token test.
5. **Control layer.** New `web/magic.js` (about 100 to 150 lines) plus CSS in `web/app.css`. Accept in Safari responsive design mode: play and pause, seek and X work at 393x852, 834x1194 and 844x390; every target is 64 px or larger. iPad only: the real touch feel and the #37 guards.
6. **`openPlayer` integration.** `web/app.js` near lines 384-446: a `magic` flag, `controls` off, `playsinline` always, `enterFullscreen` skipped, the layer stack, the X exits magic, AirPlay unchanged. Accept: no `controls` attribute; `document.fullscreenElement` is null; the AirPlay button still calls the picker. iPad only: the AirPlay picker (L13).
7. **Camera lifecycle and privacy.** `web/magic.js`: start on tap, stop on close, `visibilitychange`, `pagehide`; the camera badge and the Off button. Accept: the four privacy checks above, measured. iPad only: the dot and the home-screen permission prompt.
8. **Performance fallback.** Adaptive segmenter rate and the poster fallback driven by `live.stats`. Accept: with the throttle forced on, the page holds the video's frame rate; the poster silhouette shows if the camera is refused.
9. **Grown-ups switch and the Magic button.** `web/app.js` (#grownups sheet, movie page, episode cards). Accept: with the switch off, no Magic button and no request for `/vendor/magic/`. Risk: layout of the button row on 393 px.
10. **Docs and release.** `docs/web-ui.md` section, version bump, a real-iPad checklist. Accept: the checklist items are run once on the iPad and recorded.

### Decisions for the owner (each with a default so work can proceed)

1. Camera on for every video, or only when the child taps Magic? **Default: only on the Magic tap.**
2. Which edge does the child appear at? **Default: bottom centre, about 45 percent of the height.**
3. Is the Magic button visible to children, or behind a grown-ups switch? **Default: behind a switch, off at first.**
4. May the repo carry the built wasm (a binary of about 10 MB, an estimate)? **Default: yes, committed once, rebuilt only when cutout changes.**
5. Should the seek bar be present at all for the smallest children? **Default: yes, very thick, with play and pause as the large central button.**

## Gaps

- unverified: gzip sizes and last release dates for all eight controls and streaming projects (not fetched within the 10-fetch budget).
- unverified: wasm and bundle byte sizes for cutout plus `@mediapipe/tasks-vision` (not measured; no Bash to run `ls` or `esbuild`).
- unverified: iOS behaviour for camera permission in an installed home-screen app, the camera dot, orientation lock, Media Session and audio interruption when the camera starts; only the WebKit bug 221754 (iOS 14, microphone) was fetched.
- unverified: the cutout `getUserMedia` constraints (`audio: false`, `facingMode: 'user'`) and the stop and dispose API (cutout src/index.ts:84, src/types.ts:35 were not read in full).
- unverified: `docs/https.md` (the local CA) was not read; the brief says it exists.
- Not done: the two Bash steps. This agent has no Bash tool, so `gh api` was replaced with the GitHub search API through WebFetch, and `commit-explicit.sh` was not run. No commit was made. The files to commit are listed in `commit-files.json` with the message in `commit-msg.txt`, both in this folder.
- Not done: the controls "table" is in `controls-table.md`, not in this report, because the review-flagged rule forbids a markdown table in the report body.
- Budget note: local reads ran to 11 against the brief's 10 (the extra one was `~/.claude/review-flagged-documents.md`); web calls were 10 of 10.

## Confidence

Medium for the recommendations (plain video, own controls, no native fullscreen, esbuild plus committed output), because the key facts are sourced from WebKit's tracker, the hls.js README and our own files. Low for iPad performance and for iOS camera behaviour, because no Safari or iPad measurement exists and I fetched no primary source on those.

## Verified vs Unverified

- Verified (fetched this run, cited above): 8 sourced findings with a URL (GitHub stats; two hls.js bullets; WebKit 206854, 310661, 221754; MediaPipe docs; Media Chrome README). Local facts L1 to L16 were read from local files.
- Unverified: 4 bullets under Findings (lines 66-69) and 5 bullets under Gaps (lines 143-147) that begin `- unverified:`, 9 in all, counted with Grep. Fetch-log failures: 0 (one redirect, re-fetched at the new address).

## Reproduction

Searches (in order):
1. WebSearch: "WebKit bug getUserMedia camera capture pauses or interrupts audio playback of video element iOS Safari audio session"
2. WebSearch: "iPhone Safari Element.requestFullscreen non-video element support iOS 26 WebKit "requestFullscreen" iPhone"

Fetches (in order, outcome):
1. ok: https://api.github.com/search/repositories?q=repo:muxinc/media-chrome+repo:vidstack/player+repo:sampotts/plyr+repo:videojs/video.js+repo:shaka-project/shaka-player+repo:mediaelement/mediaelement+repo:video-dev/hls.js+repo:Dash-Industry-Forum/dash.js&per_page=20 (sub-claim 4: stars, licence, push)
2. ok: https://raw.githubusercontent.com/video-dev/hls.js/master/README.md (sub-claim 2)
3. ok: https://bugs.webkit.org/show_bug.cgi?id=310661 (sub-claim 3)
4. ok: https://bugs.webkit.org/show_bug.cgi?id=221754 (sub-claim 3)
5. redirect, re-fetched at the new address (not a failure): https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter/web_js (sub-claim 3)
6. ok: https://raw.githubusercontent.com/muxinc/media-chrome/main/README.md (sub-claim 4)
7. ok: https://developers.google.com/edge/mediapipe/solutions/vision/image_segmenter/web_js (sub-claim 3)
8. ok: https://bugs.webkit.org/show_bug.cgi?id=206854 (sub-claim 3)

The two searches and eight fetches make ten web calls. The page text returned by WebFetch was a model-written summary, so every quotation above is limited to short phrases that the summary showed as page text; longer statements are paraphrased.

Local reads (in order): Read of the output path (not found, path free); Read cutout README.md; Grep over cutout/src; Grep over web/*.js; Grep of docs/web-ui.md; Read docs/web-ui.md 778-813, 541-576, 657-692; Read web/app.js 354-453; Read cutout/bin/setup.mjs; Read ~/.claude/review-flagged-documents.md.

{"complete":true,"stage":1,"count":8}
