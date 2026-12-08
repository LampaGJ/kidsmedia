# KidsMedia Shortcut

An Apple Shortcut that lists the KidsMedia library on the Raspberry Pi box and plays a title in Infuse.

Files here:

- `KidsMedia.shortcut`: the signed Shortcut (signing mode "anyone"). Open this one.
- `KidsMedia.xml`: the unsigned source of the same Shortcut, for diffing.
- `dev/`: the generator and the offline test (see "Test" below). Not needed to use the Shortcut.

## What it does

1. Fetches `/data/library.json` from the box and checks `version` is 1.
2. Shows a menu: Movies, TV Shows, Search, Random movie, Use hotspot address.
3. Shows a numbered list. Movies: `3 · Up (2009) · 1h 37m`. Shows: `TV2 · Bluey · 3 seasons · 150 episodes`. Seasons: `1 · Season 1 · 52 episodes`. Episodes: `4 · S01E04 · Title · 7 min`. A combined file reads `S02E05-E06`.
4. After a pick it shows the details: title, year, runtime, and the bit rate. A file over 12 Mbps gets "High quality file (N Mbps), may stutter on Wi-Fi." Then a menu: Play in Infuse or Back.
5. Search asks for text and keeps the movies and shows whose title or year contains it (any case).
6. Play opens `infuse://x-callback-url/play?url=<encoded file URL>&filename=<encoded file name>`. The file URL is `<box address>/media/<path>`. Each path segment is encoded once, then the whole URL is encoded again, the same as `web/lib.js` and `docs/web-ui.md`. Source for the Infuse link: Firecore, "API for Third-Party Apps & Services", https://support.firecore.com/hc/en-us/articles/215090997-API-for-Third-Party-Apps-Services (read 2026-12-07). Infuse 8.4.7 or later.

## Install

1. Install Infuse (8.4.7 or later).
2. Send `KidsMedia.shortcut` to the iPhone, iPad or Mac (AirDrop, Files or iCloud Drive) and open it. Tap Add Shortcut.
3. On the first run iOS may ask to allow Local Network access and to open Infuse. Allow both.

## Box address

The address is set in the first block of the Shortcut, under the comment "ADDRESS".

- First Text action: `http://kidsmedia.local`. Change it to the box's IP (for example `http://192.168.1.50`) if the name does not resolve. Do not add a trailing slash.
- Second Text action: `http://10.42.0.1`. The repo makes the hotspot with `nmcli device wifi hotspot` (`docs/operations.md:53`) and sets no address, so NetworkManager's default for a shared hotspot, 10.42.0.1, applies. That is not confirmed on the box (it was off). Check with `ip -4 addr show wlan0` while the hotspot is up, and edit the Text action if it differs. Join the "KidsMedia" Wi-Fi, run the Shortcut, and choose "Use hotspot address" in the first menu. The menu then shows again with the hotspot address.

## Known limits

- If the box is off or unreachable, Shortcuts shows its own connection error and stops. A Shortcut cannot catch that. The custom alert "Is the KidsMedia box on? Try the hotspot." appears only when a reply arrives that is not a version 1 library.
- The Shortcut does not sort. It relies on the order in `library.json` (titles A to Z ignoring a leading The, A or An; seasons by number; episodes by number).
- A movie with several files plays the first file in the list. `files[0]` can be a lower resolution than the best one (the box sorts names naturally, so `(720p)` comes before `(1080p HD)`).
- Posters are not shown. A poster is `<box address>/data/<poster>`, for example `/data/art/m-up.jpg?v=0123abcd` (the `?v=` part is a content hash that makes a changed picture a new URL; keep it).
- Cancel on any list or menu stops the Shortcut. After Back on a detail screen, the list shows again up to 40 times. Random movie repeats up to 25 times.
- Search does not look at file names or episode titles. Regular-expression characters in the search text act as wildcards.
- One round trip fetches the whole library (about 100 movies, 9 shows, 800 episodes). Lists are built when needed: movies when you open Movies or Search, one season at a time for episodes.
- Reads schema version 1 only: `movies[].title|year|files[].path|durationMin|bitrateMbps` and `shows[].title|seasons[].number|name|episodes[].path|title|episode|episodeEnd|durationMin|bitrateMbps`. A schema change needs a new build (see `dev/gen_kidsmedia.py`).

## Test

Offline, no Pi, no Shortcuts.app. `dev/test_kidsmedia.py` reads `KidsMedia.xml`, runs its action graph in a small interpreter against a `library.json` served by `python3 -m http.server`, answers the menus from a script, and compares every list line, detail text and Infuse link with a plain Python version of `web/lib.js`.

```bash
mkdir -p /tmp/km-site && command cp -R shortcuts/dev/sample/data /tmp/km-site/
python3 -I shortcuts/dev/test_kidsmedia.py shortcuts/KidsMedia.xml /tmp/km-site
```

To test against a `library.json` written by the real `tools/build-site.py`, run `shortcuts/dev/make-real-fixture.sh /tmp/km-real` (needs `ffmpeg`), then the same test with `/tmp/km-real/site` as the last argument.

Last run: 250 checks, 0 failed on `dev/sample` (3 movies, 2 shows, 11 episodes, with a combined file, a null year, a null season number and a null episode number). 247 checks, 0 failed on a `library.json` written by the real `tools/build-site.py` from tiny test videos (`dev/make-real-fixture.sh`).

Not tested: import and run inside Shortcuts.app, Infuse playback, `.local` name lookup, and how the Shortcuts URL Encode action treats `'`, `(`, `)` and `,` on a device. The test runs both a strict and a lenient encoder; the link is valid with either.
