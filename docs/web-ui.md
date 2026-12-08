# Web UI

A small, offline poster-grid site served by the Pi's nginx. Open it on an iPad,
iPhone or computer, pick a movie or episode, tap Play. The Play button opens the
file in [Infuse](https://firecore.com/infuse), which streams it from the Pi. A
second button plays it in the page itself.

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
| `web/index.html`, `web/app.css`, `web/app.js`, `web/lib.js` | The app. Vanilla JS, ES modules, no build step, no library. About 26 KB, 9.3 KB gzipped. |
| `web/apple-touch-icon.png`, `web/favicon.svg` | Home-screen and tab icons. `tools/make-icon.py` renders the PNG. |
| `tools/build-site.py` | Scans the library, writes the data bundle. |
| `tools/dev-server.py` | Local stand-in for nginx, for testing on the Mac. |
| `rootfs/etc/nginx/sites-available/kidsmedia` | The nginx site. `provision.sh` phase 2b enables it and removes the stock page. |

Hand-written vanilla JS is deliberate. The app has to load fast over the Zero W's
Wi-Fi, work with no internet, and need no build tooling on the Pi. A micro-library
would add a vendored file and gain very little at this size.

## Rebuild the data

Do this on the Mac whenever the library changes. The drive must be plugged into
the Mac, because the bundle is written onto it.

```bash
python3 -I tools/build-site.py /Volumes/KidsMedia --artwork /Volumes/Media/KidsMedia/artwork
```

Options:

- `ROOT` (first argument): the library root, default `/Volumes/KidsMedia`.
- `--artwork DIR`: poster source, laid out as `<Movies|TV Shows>/<folder name>.jpg`.
  Used first. If a title has no file there, the poster embedded in the first video
  (an `attached_pic` stream) is used. If neither exists, the title has no poster and
  the app draws a coloured tile with the title. `DIR/manifest.json`, if present, also
  supplies a year for movies whose folder name has none (only entries marked
  `"match": "exact"`).
- `--out DIR`: write the bundle somewhere else (default `ROOT/.kidsmedia`). Use
  `/tmp/...` to test without touching the drive.
- `--workers N`: parallel ffprobe/ffmpeg jobs, default 4.

What it does, in order:

1. Walks `Movies/<Title>/` and `TV Shows/<Show>/[Season N/]`. It ignores dotfiles,
   `._*`, `*.part.mp4` and any `*.tmp.*` file (such as `*.art.tmp.mp4`), keeps only `.mp4` and `.m4v`, and skips
   folders with no finished video. A file that ffprobe cannot read is listed on stderr
   and left out.
2. Runs `ffprobe` on each file (duration, bitrate, tags). Results are cached in
   `OUT/cache.json`, keyed by path, size and mtime, so a re-run only probes new files.
3. Makes a 300 px wide JPEG per title in `OUT/art/<id>.jpg`, at most 40 KB (it steps
   the JPEG quality down until it fits). Thumbnails whose source did not change are
   kept. Thumbnails for titles that no longer exist are deleted.
4. Validates the result (see the schema below) and writes `OUT/library.json`. A
   validation failure stops the run before anything is written.

The build is deterministic. The same tree gives a byte-identical `library.json`.
`generated` is the newest video mtime, not the wall clock. Progress is written to
`reports/.progress/build-site.json` (and `.jsonl`) while it runs.

Measured on the test corpus: 33 movies, 4 shows, 468 episodes took about 7 s cold on
the partial T7 copy. The staging library, while it was still filling (100 movies, 6 shows, 596 episodes),
took about 10 s.

### `library.json` schema (version 1)

```jsonc
{
  "version": 1,                       // must be 1
  "generated": "2026-08-12T00:53:21Z", // newest video mtime, UTC; also the art cache-buster
  "movies": [{
    "id": "m-up",                     // "m-" + slug of the title, unique across movies and shows
    "title": "Up",                    // folder name, "_ " -> ": ", trailing "_" -> ".", year removed
    "year": 2009,                     // from "(YYYY)" in the folder name, else the artwork manifest, else null
    "poster": "art/m-up.jpg",         // relative to /data/, or null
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
`poster` that is not `art/<id>.jpg`, is missing on disk, or is over 40 KB.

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

A file with `bitrateMbps` above 12 shows "High quality file; may stutter on Wi-Fi".

"Continue" is the last 12 titles played, kept in `localStorage` on that device (key
`km.recent`). It is a shortcut back to the title page, not a resume position. The
chosen tab (All, Movies, TV Shows) is also remembered.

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
the data does not: `.kidsmedia/` lives on the T7, so plug the T7 into the Mac,
rebuild, and put it back.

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
