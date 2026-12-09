---
type: analysis
status: draft
related: [claudedocs/research/2026-12-09-magic-mode/README.md, claudedocs/research/2026-12-09-magic-mode/facts.json]
review_by: 2027-01-09
purpose: The controls-options table that the magic-mode report refers to (kept out of the report body so the report has no table).
---

# Controls options table

Stars, licence and last push are measured on 2026-12-09 from https://api.github.com/search/repositories?q=repo:muxinc/media-chrome+repo:vidstack/player+repo:sampotts/plyr+repo:videojs/video.js+repo:shaka-project/shaka-player+repo:mediaelement/mediaelement+repo:video-dev/hls.js+repo:Dash-Industry-Forum/dash.js&per_page=20 (raw values in `facts.json`). Everything marked "estimate" is from memory and not sourced this run. NOASSERTION means GitHub could not detect a licence file; the true licence needs a look at the repo.

| Option | Stars | Licence (GitHub) | Last push | Gzip size | Needs a framework | iOS and touch notes |
|---|---|---|---|---|---|---|
| Media Chrome (muxinc/media-chrome) | 2,774 | MIT | 2026-11-12 | not measured (estimate: tens of KB) | No. Web components; README says it works with `<video>` and any framework (https://raw.githubusercontent.com/muxinc/media-chrome/main/README.md) | Not measured. Styling by CSS parts and variables. Its fullscreen button is optional: leave it out. |
| Vidstack (vidstack/player) | 3,732 | MIT | 2026-10-07 | not measured (estimate: larger, a full player) | Web components, React wrappers | Not measured. Full player with its own provider layer. |
| Plyr (sampotts/plyr) | 29,961 | MIT | 2026-12-01 | not measured (estimate: about 30 KB JS plus CSS) | No | Not measured. It builds its own wrapper around the video and defaults to fullscreen controls. |
| Video.js (videojs/video.js) | 40,304 | NOASSERTION | 2026-12-09 | not measured (estimate: the biggest of the set) | No | Not measured. Its own player shell; heavy for three buttons. |
| Shaka Player UI (shaka-project/shaka-player) | 8,294 | Apache-2.0 | 2026-12-09 | not measured (estimate: large) | No | Not measured. Built for DASH and HLS through MSE, not for a plain MP4. |
| MediaElement.js (mediaelement/mediaelement) | 8,297 | MIT | 2026-11-30 | not measured (estimate: medium) | No | Not measured. Older design. |
| Hand-written layer | n/a | ours | n/a | estimate: 1 to 2 KB of JS, no extra request (it lives in `web/`) | No | We control it: the #37 guards, the sounds, 64 px or larger targets, the existing radii and z-index tokens. |

(hls.js, 17,087 stars, pushed 2026-12-09, README says Apache 2.0, and dash.js, 5,557 stars, pushed 2026-12-09, are streaming engines, not control sets. They are in `facts.json`.)
