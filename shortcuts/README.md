# KidsMedia Shortcut

An Apple Shortcut that lists the KidsMedia library on the Raspberry Pi box and plays a title in the KidsMedia web app, in Safari.

Files here:

- `KidsMedia.shortcut`: the signed Shortcut (signing mode "anyone"). Open this one.
- `KidsMedia.xml`: the unsigned source of the same Shortcut, for diffing.
- `KidsMedia-Secure-Setup.shortcut`: the signed second Shortcut, "KidsMedia Secure Setup" (signing mode "anyone"). It guides a grown-up through making the iPad trust the box's certificate. See "KidsMedia Secure Setup" below.
- `KidsMedia-Secure-Setup.xml`: the unsigned source of that Shortcut, for diffing.
- `dev/`: the generators (`gen_kidsmedia.py`, `gen_secure_setup.py`) and the offline test (see "Test" below). Not needed to use the Shortcuts.

## What it does

1. Fetches `/data/library.json` from the box and checks `version` is 1.
2. Shows a menu: Movies, TV Shows, Search, Random movie, Use hotspot address.
3. Shows a numbered list. Movies: `3 · Up (2009) · 1h 37m`. Shows: `TV2 · Bluey · 3 seasons · 150 episodes`. Seasons: `1 · Season 1 · 52 episodes`. Episodes: `4 · S01E04 · Title · 7 min`. A combined file reads `S02E05-E06`.
4. After a pick it shows the details: title, year, runtime, and the bit rate. A file over 12 Mbps gets "High quality file (N Mbps), may stutter on Wi-Fi." Then a menu: Play or Back.
5. Search asks for text and keeps the movies and shows whose title or year contains it (any case).
6. Play opens the web app's play link in Safari (an Open URL action) and the page plays the file. See "How Play works".

## How Play works

The link has this form (the agreed form with the web app in `web/`):

```
<box address>/#/play/<path>?x-success=<callback>&x-cancel=<callback>
```

For the movie `Mr. Peabody & Sherman (1080p HD).mp4` on the default address, the Shortcut opens:

```
http://kidsmedia.local/#/play/Movies/Mr.%20Peabody%20%26%20Sherman/Mr.%20Peabody%20%26%20Sherman%20%281080p%20HD%29.mp4?x-success=shortcuts%3A%2F%2Frun-shortcut%3Fname%3DKidsMedia&x-cancel=shortcuts%3A%2F%2Frun-shortcut%3Fname%3DKidsMedia
```

- `<box address>` is the address the first menu shows: `http://kidsmedia.local`, or the hotspot address after "Use hotspot address".
- `<path>` is the file's `path` from `library.json`, the same string the Shortcut would append to `/media/`. Each segment is percent-encoded once and the slashes stay. A literal `?` becomes `%3F`, `&` becomes `%26`, `+` becomes `%2B` and `#` becomes `%23`. The URL Encode action may leave `&`, `+` and `?` raw, so the Shortcut replaces them after it.
- `x-success` and `x-cancel` are the same address, `shortcuts://run-shortcut?name=KidsMedia`, URL-encoded as one query value. The page goes to `x-success` when the video ends and to `x-cancel` when the viewer closes the player. Both start a fresh run of this Shortcut, so the viewer lands on the main menu again. The page follows only callbacks that use the `shortcuts:` scheme or its own origin.
- The Shortcut sets no other parameter. The page also accepts `x-error`, `t`, `autoplay` and `title`; none is used here.

Two constants at the top of `dev/gen_kidsmedia.py` control the callback:

- `RETURN_TO_SHORTCUT = True`. Set it to `False` and the link is only `<box address>/#/play/<path>`: no callbacks, and the viewer stays on the page after the video.
- `SHORTCUT_NAME = "KidsMedia"`. The Shortcut's name and the name in the callback both come from it.

After a change, run `python3 -I shortcuts/dev/gen_kidsmedia.py <out.xml>`, then validate and sign the XML (the Shortcuts Playground plugin's `validate-shortcut` and `sign-shortcut`, or `shortcuts sign --mode anyone`). Every build writes new action UUIDs, so a diff of `KidsMedia.xml` shows every action.

## Install

1. Send `KidsMedia.shortcut` to the iPhone, iPad or Mac (AirDrop, Files or iCloud Drive) and open it. Tap Add Shortcut.
2. On the first run iOS may ask to allow Local Network access. Allow it.
3. Nothing else is needed. The web app is the box's own page at the box address.

Keep the Shortcut named `KidsMedia`. The return link finds it by that name.

## Box address

The address is set in the first block of the Shortcut, under the comment "ADDRESS".

- First Text action: `http://kidsmedia.local`. Change it to the box's IP (for example `http://192.168.1.50`) if the name does not resolve. Do not add a trailing slash.
- Second Text action: `http://10.42.0.1`. The repo makes the hotspot with `nmcli device wifi hotspot` (`docs/operations.md:53`) and sets no address, so NetworkManager's default for a shared hotspot, 10.42.0.1, applies. That is not confirmed on the box (it was off). Check with `ip -4 addr show wlan0` while the hotspot is up, and edit the Text action if it differs. Join the "KidsMedia" Wi-Fi, run the Shortcut, and choose "Use hotspot address" in the first menu. The menu then shows again with the hotspot address.

## Known limits

- Safari opens a normal tab, not the home-screen app. The web app cannot register a URL scheme, and iOS opens an http link in Safari even when the web app is on the Home Screen.
- Autoplay may be blocked. Safari can refuse to start a video that no tap began, so the page may show a big Play button. Tap it.
- The Shortcut cannot read the playback position and cannot tell whether the video was watched. The return is only a link back.
- The return starts a new run, so it opens the main menu, not the list you were in. A new run also starts on `http://kidsmedia.local` again: on the hotspot, choose "Use hotspot address" again.
- The return finds the Shortcut by its name. If the Shortcut is renamed in the Shortcuts app, the return opens nothing useful. Rename it back, or change `SHORTCUT_NAME` in the generator, rebuild and sign again, or set `RETURN_TO_SHORTCUT = False`.
- If the box is off or unreachable, Shortcuts shows its own connection error and stops. A Shortcut cannot catch that. The custom alert "Is the KidsMedia box on? Try the hotspot." appears only when a reply arrives that is not a version 1 library.
- The Shortcut does not sort. It relies on the order in `library.json` (titles A to Z ignoring a leading The, A or An; seasons by number; episodes by number).
- A movie with several files plays the first file in the list. `files[0]` can be a lower resolution than the best one (the box sorts names naturally, so `(720p)` comes before `(1080p HD)`).
- Posters are not shown. A poster is `<box address>/data/<poster>`, for example `/data/art/m-up.jpg?v=0123abcd` (the `?v=` part is a content hash that makes a changed picture a new URL; keep it).
- Cancel on any list or menu stops the Shortcut. After Back on a detail screen, the list shows again up to 40 times. Random movie repeats up to 25 times.
- Search does not look at file names or episode titles. Regular-expression characters in the search text act as wildcards.
- One round trip fetches the whole library (about 100 movies, 9 shows, 800 episodes). Lists are built when needed: movies when you open Movies or Search, one season at a time for episodes.
- Reads schema version 1 only: `movies[].title|year|files[].path|durationMin|bitrateMbps` and `shows[].title|seasons[].number|name|episodes[].path|title|episode|episodeEnd|durationMin|bitrateMbps`. A schema change needs a new build (see `dev/gen_kidsmedia.py`).

## KidsMedia Secure Setup

A second Shortcut, `KidsMedia-Secure-Setup.shortcut` (issue #54). It helps a grown-up make an iPad trust the box's certificate, so the box's https address works. Tilt and shake need that. Its name in the Shortcuts app is "KidsMedia Secure Setup".

iOS does not let a Shortcut install a configuration profile or switch on full trust for a root certificate. Only an MDM can. So the Shortcut shows each step, opens the right page, and then checks the result. The grown-up does the taps.

What it does:

1. A menu offers "Set up secure mode" and "Check secure mode".
2. Set up, step 1: an alert, then Open URL on `http://kidsmedia.local/ca/KidsMedia-Local-CA.mobileconfig`. Safari asks to allow the profile download. Wait to Return pauses the Shortcut until you come back to it.
3. Step 2 (install): a menu shows the taps in words, with two buttons. "Open the profile page" opens `prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested`. "Open Settings" opens the Settings app (`com.apple.Preferences`). Both wait for you to come back.
4. Step 3 (trust): the same, with "Open the About page" (`prefs:root=General&path=About`) and "Open Settings". The written path is Settings > General > About > Certificate Trust Settings > KidsMedia Local CA.
5. The check: an alert, then Get Contents of URL on `https://kidsmedia.local/healthz`, then the alert "Secure mode is on" (or "Not trusted yet" when the reply is empty). "Check secure mode" runs only this part.

A completed https request is the proof that the certificate is trusted, so the Shortcut does not compare the reply with `ok`. `/healthz` answers plain text, so there is no key to read, and the Shortcuts Playground reply rule (REPLY_CONTRACT.md) forbids a text test on a URL reply. The reply is written to the log.

Install: open `KidsMedia-Secure-Setup.shortcut` in Safari or Shortcuts. It is signed with mode "anyone". Shortcuts may take the name from the file name: rename it to "KidsMedia Secure Setup" in the Shortcuts app if it shows hyphens. The Shortcut writes a log with the Console app's actions, so a run that stopped can be read afterwards. Install the Console app on the iPad first, or set `LOGGING = False` in `dev/gen_secure_setup.py`, rebuild, validate and sign again.

Known limits:

- Shortcuts has no try and catch. While the certificate is not trusted, Get Contents of URL shows Shortcuts' own error and stops the run. The "Not trusted yet" alert shows only when a reply comes back empty. So the check is a menu choice (a check first would stop a fresh iPad before the guide starts), and an alert before each check says what an error means. After such a run the last line in the Console log is "Check".
- The two `prefs:` links are undocumented. Apple documents no link to the profile install screen, and many such links are reported to have stopped working on iOS 18 (not checked here). Settings may open on another page or on its first page. That is why every step names the taps and has an "Open Settings" button. The x-callback-url scheme is not part of this: it returns to a Shortcut, and these links go to Settings.
- Wait to Return is meant to resume when you come back to Shortcuts. If the run is lost while you are in Settings, run the Shortcut again and choose "Check secure mode".
- The file holds only these addresses: the profile link, `https://kidsmedia.local/healthz` and the two `prefs:` links. It holds no key and no certificate. The box's `/secure` page is not used.

After a change, run `python3 -I shortcuts/dev/gen_secure_setup.py shortcuts/KidsMedia-Secure-Setup.xml`, then validate (`validate-shortcut --target-platform ios`) and sign (`sign-shortcut`, or `shortcuts sign --mode anyone`) the XML, and save the signed file as `shortcuts/KidsMedia-Secure-Setup.shortcut`. Every build writes new action UUIDs.

## Test

Offline, no Pi, no Shortcuts.app. `dev/test_kidsmedia.py` reads `KidsMedia.xml`, runs its action graph in a small interpreter against a `library.json` served by `python3 -m http.server`, answers the menus from a script, and compares every list line and detail text with a plain Python version of `web/lib.js`. On every Play it checks the link: its form, the encoded path against the library path, both callbacks, and that `/media/<path>` answers 200 on the server. It also checks hand-written literal links for known titles (one path with spaces, parentheses, an ampersand and an apostrophe; one with `?`; one with `#`), and the exact link on `http://kidsmedia.local` and on the hotspot address.

```bash
mkdir -p /tmp/km-site && command cp -R shortcuts/dev/sample/data /tmp/km-site/
python3 -I shortcuts/dev/test_kidsmedia.py shortcuts/KidsMedia.xml /tmp/km-site
```

To test against a `library.json` written by the real `tools/build-site.py`, run `shortcuts/dev/make-real-fixture.sh /tmp/km-real` (needs `ffmpeg`), then the same test with `/tmp/km-real/site` as the last argument.

To test a build with the return turned off, flip the constant in a copy of the generator, build from the copy, and add `--no-return`:

```bash
sed 's/^RETURN_TO_SHORTCUT = True/RETURN_TO_SHORTCUT = False/' shortcuts/dev/gen_kidsmedia.py > /tmp/gen-off.py
python3 -I /tmp/gen-off.py /tmp/KidsMedia-off.xml
python3 -I shortcuts/dev/test_kidsmedia.py /tmp/KidsMedia-off.xml /tmp/km-site --no-return
```

The same command also checks KidsMedia Secure Setup (sections 12 and 13 of its output; 91 checks, run whatever XML is passed). They cover: the URLs the plist may hold (the three `kidsmedia.local` URLs and the two `prefs:` links, nothing else), no key and no callback link, the Console logger actions, the alert and menu words, Wait to Return after every open, and the runs for a trusted, an empty and a failing request. Every request there is answered by a function in the test; nothing contacts `kidsmedia.local`. They also check that the XML is what `gen_secure_setup.py` writes (UUIDs aside) and that the signed file is an Apple Encrypted Archive.

Last run: 485 checks, 0 failed on `dev/sample` (5 movies, 2 shows, 11 episodes, with a combined file, a null year, a null season number, a null episode number and a title whose path holds `?`). 483 checks, 0 failed on a `library.json` written by the real `tools/build-site.py` from tiny test videos (`dev/make-real-fixture.sh`). 459 checks, 0 failed on `dev/sample` for a build with `RETURN_TO_SHORTCUT = False` and `--no-return`. Before the Secure Setup checks these were 394, 392 and 368.

Not tested: import and run inside Shortcuts.app or on a device; Safari opening the link; the callback round trip (the page going to `shortcuts://run-shortcut?name=KidsMedia`, any confirmation Safari asks for first, and Shortcuts starting again); playback in the web app; `.local` name lookup; and how the Shortcuts URL Encode action treats `'`, `(`, `)` and `,` on a device. The test runs both a strict and a lenient encoder; the link is valid with either.

Not tested for KidsMedia Secure Setup (needs an iPad): importing the signed file, and whether the iPad needs "Allow Untrusted Shortcuts" for a file signed with mode "anyone" (expected no, not seen); the Safari profile prompt after Open URL; the Settings steps; both `prefs:` links on iOS 26 (undocumented, unverified); that Open App opens Settings on iPadOS; that Wait to Return resumes after Safari or Settings; whether Get Contents of URL really fails on an untrusted certificate in the Shortcuts app on that iOS version, and how it fails (an error that stops the run, or an empty reply); the Local Network prompt for `kidsmedia.local`; and the Console app's actions on the iPad.
