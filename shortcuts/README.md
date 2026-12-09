# KidsMedia Shortcut

An Apple Shortcut that lists the KidsMedia library on the Raspberry Pi box and plays a title in the KidsMedia web app, in Safari.

Files here:

- `KidsMedia.shortcut`: the signed Shortcut (signing mode "anyone"). Open this one.
- `KidsMedia.xml`: the unsigned source of the same Shortcut, for diffing.
- `KidsMedia-Secure-Setup.shortcut`: the signed second Shortcut, "KidsMedia Secure Setup" (signing mode "anyone"). It helps make the iPad trust the box's certificate: the `/secure` page runs it with a short text (ping, profile, settings or trust), and run by hand it guides a grown-up through the steps. See "KidsMedia Secure Setup" below.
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

A second Shortcut, `KidsMedia-Secure-Setup.shortcut` (issue #54). It helps make an iPad trust the box's certificate, so the box's https address works. Tilt and shake need that. Its name in the Shortcuts app is "KidsMedia Secure Setup".

iOS does not let a Shortcut install a configuration profile or switch on full trust for a root certificate. Only an MDM can. So the Shortcut opens the right pages, tells the box what ran, and checks the result. The grown-up does the taps. It needs only Shortcuts and Safari, and the box on the same Wi-Fi. The first time, iOS asks whether Shortcuts may use the local network: say OK. It does not use the Console app.

It runs in one of two ways, chosen by the text it is given (the Shortcut Input). It tests that text first, before it shows anything.

### Run by the /secure page: four text modes

The box's `/secure` page runs the Shortcut with a short text. Each mode does one thing, shows no alert, asks nothing, and ends in Stop and Output, so the page gets an answer. Every mode also tells the box that the Shortcut ran (see "Phoning home" below).

| Text | What it does, in this order | Output |
| --- | --- | --- |
| `ping` | Calls `http://kidsmedia.local/state/v1/setup/seen?step=shortcut`. No alert, no app opens. The page learns that the Shortcut is installed and can reach the box. | `pong` |
| `profile` | Open URL on `http://kidsmedia.local/state/v1/setup/profile`: Safari offers the profile, and the box records the download. Then the same call as in `ping`. | `profile` |
| `settings` | Open URL on `prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested`: Settings, on the install page. Then the same call. | `settings` |
| `trust` | Open URL on `prefs:root=General&path=About`: Settings, on the About page. Then the same call, then `https://kidsmedia.local/state/v1/setup/seen?step=trust`. | `trust` |

The page calls it like this. The same call, with a text in and a text out, ran from page JavaScript on macOS and on an iPhone in the stopthemadness spike (`claudedocs/research/2026-12-06-shortcuts-roundtrip/findings.md` in that repo):

```
shortcuts://x-callback-url/run-shortcut?name=KidsMedia%20Secure%20Setup&input=text&text=ping&x-success=<url>&x-error=<url>
```

When the run ends, Shortcuts opens `x-success` with the output added as `?result=pong`. On an error it opens `x-error` with `?errorMessage=` and `?errorCode=`. The page has to follow these rules:

- Write the spaces of the name as `%20`, never `+`. `URLSearchParams` writes `+`, and the scheme does not decode it. The name then matches nothing, and nothing happens, with no error callback. So a missing Shortcut cannot be told apart by `x-error` alone.
- For `ping`, pass `x-success` and `x-error`. `?result=pong` means installed and able to reach the box. `?errorMessage=` means installed, but the call to the box failed (box off, or Shortcuts not allowed to use the local network). Coming back with neither means the Shortcut is missing.
- For `profile`, `settings` and `trust`, pass neither. Each opens its page first and calls the box after, and either callback would open the page again at once and pull Safari back over the profile prompt or over Settings. Let the page notice the owner's return by itself and ask the box what it has recorded. This is not verified on a device.
- Use Safari. It asks "Open in Shortcuts?". Another default browser may swallow `shortcuts://` without a prompt.
- It is a navigation round trip: the page reloads at `x-success`. Keep state in `sessionStorage` or in the return URL. The `x-success` address must be reachable from the iPad (`kidsmedia.local`, not `127.0.0.1`).
- The profile address no longer ends in `.mobileconfig`. Safari decides from the reply's Content-Type (`application/x-apple-aspen-config`), so the box has to send it.
- A Shortcut cannot tell whether a `prefs:` link worked, so these modes have no "Open Settings" fallback button. They open the link and end. The page shows the taps in words.
- Any other text, and no text at all, runs the walkthrough below. The x-callback-url scheme is the page's way into the Shortcut. The `prefs:` links go to Settings and are not callbacks.

### Phoning home

The Shortcut tells the box what ran with plain Get Contents of URL calls, not over SSH (that would put a Pi login on the iPad). The box's state service answers:

| Call | Meaning |
| --- | --- |
| `GET http://kidsmedia.local/state/v1/setup/seen?step=shortcut` | The Shortcut ran on this device. |
| `GET https://kidsmedia.local/state/v1/setup/seen?step=trust` | Trust is on. This call completes only if the certificate is trusted. The reply is JSON, `{"v":1,"recorded":true}`. |
| `http://kidsmedia.local/state/v1/setup/profile` | Serves the profile and records the download. It is opened in Safari (Open URL), not fetched. |

Shortcuts has no try and catch, so a failed call cannot be skipped. It stops the run with Shortcuts' own error (or calls the page's `x-error`). Only a transport failure counts: box off, no Wi-Fi, local network refused, certificate not trusted. An HTTP error page such as a 404 is just a reply. So each call sits where a failure does the least harm:

- `ping` and the walkthrough make the call first. In `ping` a failure is the answer: the Shortcut is installed but cannot reach the box. The walkthrough cannot finish without the box, so it stops at once, before the grown-up has done any taps. The first call also brings up iOS's local network question while Shortcuts is in front.
- `profile`, `settings` and `trust` open their page first and call after, so a failed call can never stop Safari or Settings from opening. A call after Open URL runs while Shortcuts is in the background: it may run late, or only when you come back to Shortcuts. This is not verified on a device.
- `trust` also makes the https call, after the other. While trust is still off, which is the usual case when this mode runs, that call fails and the run ends in Shortcuts' error, always after Settings has opened. The page's own https request is the reliable trust test.
- Nothing reads a reply except the walkthrough's check, and that only tests that some text came back.

### Run by hand: the guided walkthrough

Open the Shortcut from the Shortcuts app. It first makes the `ping` call, then shows a menu and numbered steps:

1. A menu offers "Set up secure mode" and "Check secure mode".
2. Set up, step 1: an alert, then Open URL on the profile address. Safari asks to allow the profile download. Wait to Return pauses the Shortcut until you come back to it.
3. Step 2 (install): a menu shows the taps in words, with two buttons. "Open the profile page" opens the `settings` link above. "Open Settings" opens the Settings app (`com.apple.Preferences`). Both wait for you to come back.
4. Step 3 (trust): the same, with "Open the About page" (the `trust` link above) and "Open Settings". The written path is Settings > General > About > Certificate Trust Settings > KidsMedia Local CA.
5. The check: an alert, then Get Contents of URL on `https://kidsmedia.local/state/v1/setup/seen?step=trust`, then the alert "Secure mode is on" (or "Not trusted yet" when the reply is empty). "Check secure mode" runs only this part.

A completed https request is the proof that the certificate is trusted, so the Shortcut does not compare the reply with anything: the If only tests that some text came back (the reply is JSON, `{"v":1,"recorded":true}`). The Shortcuts Playground reply rule (REPLY_CONTRACT.md) forbids a text test on a URL reply. The four mode tests compare the Shortcut Input, a typed value the page sends, not a reply, so that rule does not touch them.

Install: open `KidsMedia-Secure-Setup.shortcut` in Safari or Shortcuts. It is signed with mode "anyone", the same as `KidsMedia.shortcut`. The imported name may follow the file name (not verified): if the Shortcut shows `KidsMedia-Secure-Setup`, the page's call finds nothing. Rename it to "KidsMedia Secure Setup" in the Shortcuts app, or serve the file under the name `KidsMedia Secure Setup.shortcut` (a `Content-Disposition` header does that).

Known limits:

- Shortcuts has no try and catch. While the certificate is not trusted, Get Contents of URL shows Shortcuts' own error and stops the run. The "Not trusted yet" alert shows only when a reply comes back empty. So the check is a menu choice (a check first would stop a fresh iPad before the guide starts), and an alert before each check says what an error means. The page does not have this problem: it can ask the box what it has recorded.
- The two `prefs:` links are undocumented. Apple documents no link to the profile install screen, and many such links are reported to have stopped working on iOS 18 (not checked here). Settings may open on another page or on its first page. That is why every walkthrough step names the taps and has an "Open Settings" button.
- Wait to Return is meant to resume when you come back to Shortcuts. If the run is lost while you are in Settings, run the Shortcut again and choose "Check secure mode".
- The file holds only these addresses: the two `seen` calls, the profile address and the two `prefs:` links. It holds no key and no certificate, no link to the `/secure` page, and no `shortcuts://` link: the page calls the Shortcut, and the Shortcut never calls anything back.
- The Console logging of the first build is gone, because the owner's devices have no Console app. That build is in git history (commit `20cfc01`).

After a change, run `python3 -I shortcuts/dev/gen_secure_setup.py shortcuts/KidsMedia-Secure-Setup.xml`, then validate (`validate-shortcut --target-platform ios`) and sign (`sign-shortcut`, or `shortcuts sign --mode anyone`) the XML, and save the signed file as `shortcuts/KidsMedia-Secure-Setup.shortcut` with mode 0644. Every build writes new action UUIDs. A copy of the signed file served by the box (for example under `web/`) has to be copied again after each build.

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

The same command also checks KidsMedia Secure Setup (sections 12 and 13 of its output; 155 checks, run whatever XML is passed). They cover: the URLs the plist may hold (exactly the two `seen` URLs, the profile URL and the two `prefs:` links, nothing else); no key, no certificate text and no `shortcuts://` link; that no other app (no Console action) is needed; the four text modes (each tested before anything is shown, each ending in Stop and Output of `pong`, `profile`, `settings` or `trust`, none showing an alert, a menu or a wait, the compare being Is and not Contains or Begins With, and every call to the box where it should be: first in `ping` and in the walkthrough, after the Open URL in the other three); the alert and menu words; Wait to Return after every open; and runs for each input (no input, an empty text, a word that is not a mode, a near miss of a mode, each of the four modes) and for a box that answers, one that answers with no text, one whose https call fails, and one that cannot be reached. Every request there is answered by a function in the test; nothing contacts `kidsmedia.local`. They also check that the XML is what `gen_secure_setup.py` writes (UUIDs aside) and that the signed file is an Apple Encrypted Archive.

Last run: 549 checks, 0 failed on `dev/sample` (5 movies, 2 shows, 11 episodes, with a combined file, a null year, a null season number, a null episode number and a title whose path holds `?`). 547 checks, 0 failed on a `library.json` written by the real `tools/build-site.py` from tiny test videos (`dev/make-real-fixture.sh`). 523 checks, 0 failed on `dev/sample` for a build with `RETURN_TO_SHORTCUT = False` and `--no-return`. Before the Secure Setup checks these were 394, 392 and 368; with the first Secure Setup build (a guided walkthrough only), 485, 483 and 459.

Not tested: import and run inside Shortcuts.app or on a device; Safari opening the link; the callback round trip (the page going to `shortcuts://run-shortcut?name=KidsMedia`, any confirmation Safari asks for first, and Shortcuts starting again); playback in the web app; `.local` name lookup; and how the Shortcuts URL Encode action treats `'`, `(`, `)` and `,` on a device. The test runs both a strict and a lenient encoder; the link is valid with either.

Not tested for KidsMedia Secure Setup (needs an iPad): importing the signed file, which name it gets (the plist name or the file name), and whether the iPad needs "Allow Untrusted Shortcuts" for a file signed with mode "anyone" (expected no, not seen); Shortcuts' Local Network permission prompt for the first call to `kidsmedia.local`, and what a refusal does (the call fails; in `ping` the page should get `x-error`); whether a failing Get Contents of URL in `ping` really calls `x-error` with the error message, and whether an unknown Shortcut name calls it (the spike saw a wrong name do nothing and call nothing); whether the page's `ping` really gets `?result=pong` back through `x-success` on this iOS (the spike proved the round trip with another Shortcut, on an iPhone), and whether Stop and Output with "Do Nothing" for nowhere to output leaves that callback alone; whether the call after Open URL in `profile`, `settings` and `trust` completes while Shortcuts is in the background, or only when you come back to it; what the owner sees when the https call in `trust` fails (it fails while trust is off); whether Safari asks "Open in Shortcuts?" on every call; whether Stop and Output imports as written (`WFOutput` as a variable, `WFNoOutputSurfaceBehavior` "Do Nothing"; the validator accepts it, and the bundled references have no example of it); whether the Is test on the Shortcut Input matches the text the page sends, and whether a run with no input goes to the walkthrough (and not to a "Stop and Respond" or an input prompt); the Safari profile prompt after Open URL on the new profile address (it ends in `profile`, so the box has to send the profile Content-Type); the Settings steps; both `prefs:` links on iOS 26 (undocumented, unverified); that Open App opens Settings on iPadOS; that Wait to Return resumes after Safari or Settings; and whether Get Contents of URL really fails on an untrusted certificate in the Shortcuts app on that iOS version, and how it fails (an error that stops the run, or an empty reply).
