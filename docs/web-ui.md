# Web UI

A small, offline coverflow site for young children, served by the Pi's nginx.
Open it on an iPad or iPhone (iPad and iPhone Safari are the first-class targets).
A big Movies / TV toggle sits on top. Swipe a row of large posters, tap the centred
one. A movie opens a huge Play button. A show opens a row of season cards and a big
episode list. Play opens the file in [Infuse](https://firecore.com/infuse), which
streams it from the Pi. A smaller "Play here" button plays it in the page itself.

There is no server-side code on the Pi. The page is static files, the library
index is one JSON file, and nginx serves the video.

## How it works

```
Mac (build time)                         Pi (run time)
tools/build-site.py  --writes-->  T7:/.kidsmedia/library.json + art/*.jpg
                                              |  mounted read-only at /srv/media
web/  --deploy.sh-->  /opt/kidsmedia/web      v
                              nginx :80   /         -> /opt/kidsmedia/web
                                          /data/    -> /srv/media/.kidsmedia/
                                          /media/   -> /srv/media/   (Range, 206)
```

| Path | What it is |
|---|---|
| `web/index.html`, `web/app.css`, `web/app.js`, `web/lib.js` | The app. Vanilla JS, ES modules, no build step, no library, no web font. |
| `web/apple-touch-icon.png`, `web/favicon.svg` | Home-screen and tab icons. `tools/make-icon.py` renders the PNG. |
| `tools/build-site.py` | Scans the library, writes the data bundle. |
| `tools/dev-server.py` | Local stand-in for nginx, for testing on the Mac. |
| `rootfs/etc/nginx/sites-available/kidsmedia` | The nginx site. `provision.sh` phase 2b enables it and removes the stock page. |

Hand-written vanilla JS is deliberate. The app has to load fast over the Zero W's
Wi-Fi, work with no internet, and need no build tooling on the Pi. A micro-library
would add a vendored file and gain very little at this size.

## The interface (v2)

- **Coverflow, no script in the scroll path.** Each row is a `scroll-snap-type: x mandatory`
  flex row (`scroll-snap-stop: always`, cards `scroll-snap-align: center`). Every card defines a
  named view timeline (`view-timeline: --it inline`) with `view-timeline-inset` chosen so the
  neighbouring card sits at 0% / 100% and the centred card at 50%. The card animates `transform`
  (`translateX`, `rotateY`, `scale`) and `opacity` only, which a browser can run on the
  compositor; the title under the card fades with `opacity`. `perspective` is on the row.
- **Fallback.** Wrapped in `@supports (animation-timeline: view())` and
  `prefers-reduced-motion: no-preference`. Without them the row is a flat snap row, the centred
  card is full size and the rest are scaled back (a `.on` class that `app.js` sets).
- **What JavaScript does.** It builds the cards from `library.json`, routes between the screens
  (`#/`, `#/movie/<id>`, `#/show/<id>[/<season index>]`), and when a swipe has **settled**
  (`scrollend`; older Safari: 140 ms after the last `scroll` event) marks the centred card,
  loads thumbnails for the centre +-6 cards and the big poster for the centre +-1 only, and
  tints the page glow with the centred title's `color`. A tap on a side card first brings it to
  the centre; a tap on the centred card opens it. In a show, the centred season card selects
  the episode list below it.
- **Looks.** `font-family: ui-rounded, system-ui` at weight 800 (no font download, so it works on
  the box's own hotspot), dark theme, title 44 px or more, touch targets 64 px or more,
  `100dvh` layout, safe-area insets, standalone (add to home screen) meta tags kept.
  There are no `:hover` rules: touch has no hover, so every state is `:active` or `:focus-visible`.
- **Wording for children.** A file above 12 Mbps says "Extra big movie. It might get jumpy on
  Wi-Fi." (or "Extra big. It might get jumpy." on an episode). The browser player says "Oops!
  This one won't play here. Try the big Play button."
- **Search** is a small secondary round button in the top bar; the main path needs no typing.

Bytes: the centre-card view fetches 3 big posters (centre and one neighbour each side) and 13
thumbnails. Measured on the 116-movie build at card 40: about 494 KB of big posters plus 387 KB
of thumbnails, 0.88 MB in all, about 0.25 s at the Pi Zero W's 3.6 MB/s. nginx already serves
`/data/art/` (and so `/data/art/hi/`) with a long `immutable` cache; the app adds `?v=<generated>`.

## Rebuild the data

The build runs on the Mac and no longer needs the T7. It reads any number of library roots
and writes to a directory of your choice (default `/tmp/kidsmedia-web-build`).

```bash
python3 -I tools/build-site.py \
  --root /Volumes/Media/KidsMedia/Videos \
  --root /Volumes/Process/KidsMedia-overflow/Videos \
  --artwork /Volumes/Media/KidsMedia/artwork \
  --hires /Volumes/Media/KidsMedia/artwork-hires
# to put it on the drive instead:  --out /Volumes/KidsMedia/.kidsmedia
```

Options:

- `ROOT` (first argument) and `--root DIR` (repeatable): library roots, laid out as
  `Movies/<Title>/...` and `TV Shows/<Show>/...`. The library is the union of all roots. The
  same relative path in two roots counts once. Default when none is given: `/Volumes/KidsMedia`.
  Paths in `library.json` stay relative to the T7 root.
- `--out DIR`: where the bundle goes. Default `/tmp/kidsmedia-web-build`. The old default (the
  drive) is now opt-in.
- `--artwork DIR`: poster source, laid out as `<Movies|TV Shows>/<folder name>.jpg`. If a title
  has no file there, the poster embedded in the first video (an `attached_pic` stream) is used.
  `DIR/manifest.json`, if present, supplies a year for movies whose folder name has none (only
  entries marked `"match": "exact"`).
- `--hires DIR`: high-resolution posters in the same layout, written by
  `claudedocs/research/2026-12-08-web-ui-coverflow/capture-hires.py`. Preferred over `--artwork`
  for both tiers, so the card and the big poster always show the same art.
- `--workers N`: parallel ffprobe/ffmpeg jobs, default 4.

What it does, in order:

1. Walks `Movies/<Title>/` and `TV Shows/<Show>/[Season N/]` in every root. It ignores dotfiles,
   `._*`, `*.part.mp4` and any `*.tmp.*` file, keeps only `.mp4` and `.m4v`, and skips folders
   with no finished video. A file that ffprobe cannot read is listed on stderr and left out.
2. Runs `ffprobe` on each file. Results are cached in `OUT/cache.json`, keyed by path, size and
   mtime.
3. Makes two images per title: a 300 px wide card, `OUT/art/<id>.jpg`, at most 40 KB; and a big
   poster, `OUT/art/hi/<id>.jpg`, at most 1500 px tall (never upscaled), progressive when
   `jpegtran` is installed, stepping quality then height until it is 250 KB or less. A title
   whose source is shorter than 600 px gets no big poster. Images for titles that no longer
   exist are deleted.
4. Computes `color`, a vivid dominant colour from the card (weighted hue histogram of an 8x12
   downscale).
5. Validates the result and writes `OUT/library.json`. A validation failure stops the run
   before anything is written.

The build is deterministic. The same trees give a byte-identical `library.json`. `generated`
is the newest video mtime, not the wall clock. Progress goes to
`reports/.progress/build-site.json` (and `.jsonl`) while it runs.

Measured, cold, on the Mac with both roots: 116 movies, 13 shows, 1273 episodes, 129 cards,
126 big posters took about 14 s. Big posters: 21.4 MB in all, 170 KB on average, 249 KB at most.
Cards: 4.0 MB, 31 KB on average.

### Where the big posters come from

`capture-hires.py` keeps each title's identity from the artwork store (the pinned TVDB id, or the
IMDb id for the OMDb entries), so it cannot re-introduce a wrong-title match. TVDB posters top
out at 680x1000 for every title probed. A larger image therefore comes from the OMDb Poster API
for that title's IMDb id (up to 2000x3000, capped by IMDb's own file). Policy `prefer-large`
(default) takes it when it is at least 1000 px tall, even when it is a different poster than the
TVDB one; `--art-policy same-art` takes a bigger file only when it is the same artwork. The
manifest marks every changed title `artChanged: true`, and
`art-changed-before-after.jpg` shows the old and new poster side by side. The 13 shows stay at
680x1000, because IMDb's TV posters are smaller. The embedded poster inside each video is not
changed.

### `library.json` schema (version 1)

Version 2 of the UI adds only optional fields (`posterHi`, `color`), so the version stays 1 and the
Shortcut, which ignores unknown fields, is unaffected (its test passes: 250 checks on the sample
library with the new fields added, 247 on a library built by this script).

```jsonc
{
  "version": 1,                       // must be 1
  "generated": "2026-08-12T00:53:21Z", // newest video mtime, UTC; also the art cache-buster
  "movies": [{
    "id": "m-up",                     // "m-" + slug of the title, unique across movies and shows
    "title": "Up",                    // folder name, "_ " -> ": ", trailing "_" -> ".", year removed
    "year": 2009,                     // from "(YYYY)" in the folder name, else the artwork manifest, else null
    "poster": "art/m-up.jpg",         // relative to /data/, or null
    "posterHi": "art/hi/m-up.jpg",    // optional: big poster, <= 1500 px tall, <= 250 KB; absent when the source is small
    "color": "#3a9bd6",               // optional: dominant colour of the poster, "#rrggbb"
    "files": [{
      "path": "Movies/Up/Up (1080p HD).mp4", // relative to the library root, no leading slash
      "durationMin": 97,              // whole minutes, at least 1
      "bitrateMbps": 3.2              // overall bitrate, 1 decimal
    }]
  }],
  "shows": [{
    "id": "s-bluey",                  // "s-" + slug
    "title": "Bluey",
    "poster": "art/s-bluey.jpg",      // or null
    "posterHi": "art/hi/s-bluey.jpg", // optional, as for movies
    "color": "#7cc4d8",               // optional
    "seasons": [{
      "number": 1,                    // integer, or null for a non-numbered folder or loose files
      "name": "Season 1",             // "Specials" for season 0; the folder name for other folders; "Episodes" for loose files
      "episodes": [{
        "path": "TV Shows/Bluey/Season 1/Bluey - S01E02 - Hospital.mp4",
        "title": "Hospital",
        "episode": 2,                 // integer or null
        "episodeEnd": 3,              // optional: set on combined files such as "S02 E05-E06"
        "durationMin": 7,
        "bitrateMbps": 8.6
      }]
    }]
  }]
}
```

`build-site.py` rejects: a wrong `version`; a missing or empty `title`, `files`,
`seasons` or `episodes`; a duplicate `id`; a `path` that is absolute, contains `..`
or does not exist under the root; a negative or non-numeric duration or bitrate; a
`poster` that is not `art/<id>.jpg`, is missing on disk, or is over 40 KB; a `posterHi` that is
not `art/hi/<id>.jpg`, is missing or is over 300 KB; a `color` that is not `#rrggbb`.

Sorting: titles ignore a leading "The", "A" or "An" (so "A Close Shave" sorts under C).
Seasons sort by number. Episodes sort by episode number, then by natural title order.

How an episode is read:

- Season: the `Season N` folder wins. Otherwise the `season_number` tag, then `SxxExx`
  in the file name.
- Episode number: the `episode_sort` tag, then `SxxExx` or a leading number
  (`01 Eternal Youth.m4v`) in the file name.
- Title: taken from the file name first (`Show - S01E02 - Title`, `Show S01E02 Title`,
  `S01 E02-E03 - Title`, `01 Title`), with a trailing quality tag such as
  `(480p - DVDRip)` removed. The `title` tag is the fallback. File names win because
  some combined-episode files carry the title of only one episode, or a stray `E06 -`
  prefix, in the tag.

## Play links

The Play button is an ordinary link:

```
infuse://x-callback-url/play?url=<percent-encoded http URL of the file>&filename=<percent-encoded file name>
```

The file URL is `location.origin + '/media/' + each path segment encoded`. Every
segment goes through `encodeURIComponent`, plus `! ' ( ) * ` which that function
leaves alone. The whole URL is then encoded again as the `url` value. Real output
for `Movies/Mr. Peabody & Sherman/Mr. Peabody & Sherman (1080p HD).mp4` served from
`http://127.0.0.1:8098`:

```
infuse://x-callback-url/play?url=http%3A%2F%2F127.0.0.1%3A8098%2Fmedia%2FMovies%2FMr.%2520Peabody%2520%2526%2520Sherman%2FMr.%2520Peabody%2520%2526%2520Sherman%2520%25281080p%2520HD%2529.mp4&filename=Mr.%20Peabody%20%26%20Sherman%20(1080p%20HD).mp4
```

Decoding the `url` value once gives
`http://127.0.0.1:8098/media/Movies/Mr.%20Peabody%20%26%20Sherman/Mr.%20Peabody%20%26%20Sherman%20%281080p%20HD%29.mp4`,
a valid URL in which `&` is `%26` and a space is `%20`. Because the link uses
`location.origin`, it works at any address the Pi has: its home-network name or IP,
or the hotspot address.

Source: Firecore, "API for Third-Party Apps & Services",
<https://support.firecore.com/hc/en-us/articles/215090997-Callback-URLs-iOS->
(read 2026-12-07). The play action is `infuse://x-callback-url/play?url=<video-url>`.
`filename` (optional) improves metadata matching, `position` (seconds) and `sub`
(subtitle URL) are optional, and `x-success` / `x-error` are optional callbacks. The
article says values should be URL-encoded and asks for Infuse 8.4.7 or later. The app
sends `url` and `filename` only.

The "Play in browser" button opens a full-screen `<video controls playsinline>` on
`/media/...` (same origin). Closing it stops the download. Safari plays H.264 MP4/M4V
with AAC audio. Other codecs may not play there, which is what Infuse is for.

A file with `bitrateMbps` above 12 shows "Extra big movie. It might get jumpy on Wi-Fi."

The page remembers, in `localStorage` on that device, the chosen tab, the last centred card
per tab (`km.pos.movies`, `km.pos.shows`) and the last season per show. The v1 "Continue"
row is gone; the row simply reopens where the child left it.

## Deploy

`deploy.sh` already syncs the whole repo directory to `/opt/kidsmedia` with
`rsync -a --delete`, so `web/`, `tools/` and the nginx site file ride along. It now
also skips `reports/` and `.DS_Store`. Then:

```bash
./deploy.sh --provision        # installs the nginx site, enables it, drops the stock page, tests and reloads nginx
./deploy.sh --verify           # runs verify/check-all.sh, now with a "web ui" section
```

`provision.sh` phase 2b is idempotent and runs `nginx -t` before it reloads, so a
bad config never takes the running server down. `deploy.sh` refuses to run while the
overlay is on, so app changes follow the same disable-overlay, deploy, re-enable
routine as any other config change (see [operations.md](operations.md)). Rebuilding
the data does not: `.kidsmedia/` lives on the T7, so build into `/tmp/kidsmedia-web-build`
on the Mac, then copy `library.json` and `art/` into the T7's `.kidsmedia/` (or plug the T7 into
the Mac and pass `--out /Volumes/KidsMedia/.kidsmedia`).

nginx routes (`rootfs/etc/nginx/sites-available/kidsmedia`):

| URL | Serves | Caching |
|---|---|---|
| `/` | `/opt/kidsmedia/web` | revalidate every time |
| `/data/library.json` | `/srv/media/.kidsmedia/library.json` | `no-cache` |
| `/data/art/*` | `/srv/media/.kidsmedia/art/` | 30 days, immutable (the app adds `?v=<generated>`) |
| `/data/*` (anything else, such as `cache.json`) | 404 | |
| `/media/*` | `/srv/media/` | Range requests, 206 |
| `/healthz` | `ok` | |
| any path with a dot-segment (`/.DS_Store`, `/media/.Spotlight-V100/...`) | 404 | |

Settings for the Zero W: `sendfile on`, `sendfile_max_chunk 512k` (so one movie
transfer cannot starve the single core), `tcp_nopush on`, `access_log off` (logs would
fill the overlay's RAM), gzip for JSON, JS, CSS and SVG only, `autoindex off`.

## Offline and hotspot behaviour

The app makes no external requests. There are no CDN fonts, scripts or images, and
the font stack is the system font. It loads the same way with or without internet,
including when the Pi is running as its own hotspot. If `library.json` cannot be
loaded the page says "Can't load the library. Is the drive plugged in?" with a Try
again button.

To save it to the iPad: Safari, Share, Add to Home Screen. It opens full screen with
the KidsMedia icon. Dark and light themes follow the device, and animations turn off
when the device asks for reduced motion.

## Testing on the Mac

```bash
python3 -I tools/build-site.py /Volumes/KidsMedia --artwork /Volumes/Media/KidsMedia/artwork --out /tmp/km-data
python3 -I tools/dev-server.py --data /tmp/km-data --media /Volumes/KidsMedia --port 8099
# open http://127.0.0.1:8099/
```

`dev-server.py` maps `/`, `/data/` and `/media/` the way nginx does, with Range
support. The nginx site itself was also checked with a real nginx run from Homebrew
against the same files (paths substituted): `nginx -t` passes, `/`, `/healthz`,
`/data/library.json` (gzip, no-cache) and `/data/art/*` return 200, a Range request
returns 206, `/.DS_Store`, `/media/.DS_Store` and `/data/cache.json` return 404.

## Known limits

- **Wi-Fi is the bottleneck.** The Zero W moves about 29 Mbps in total. Files above
  roughly 12 Mbps (in the staging library: Zootopia 2 at 24.5 Mbps, Moana at 20.5,
  Minions and Monsters at 16.4) can stutter
  or buffer, and two people streaming at once will share that. The note in the app
  is a warning, not a block.
- **Infuse and plain HTTP.** The Firecore article lists no setting for the `play`
  action and does not say whether `http://` (as opposed to `https://`) URLs are
  accepted. Its own encoding example uses an `http://` LAN address. This has not been
  tested on a device. If Infuse refuses the URL, look in Infuse's settings for a
  direct-URL or network-access allowance, and check that the iPad is on the Pi's
  network and can reach the Pi's IP or name. A `.local` name resolves in Safari more
  reliably than in other apps, so the Pi's IP address is the safe fallback to type.
- **Infuse needs to be installed** (8.4.7 or later). The link does nothing on a
  device without it. "Play in browser" still works there.
- **No resume position, watched marks or accounts.** Infuse keeps its own history.
- **Search matches titles (and years),** not episode titles or plots.
- **Rebuild is manual.** New media does not appear until you rerun `build-site.py`
  with the T7 on the Mac.
