# KidsMedia Shortcut

An Apple Shortcut that lists the KidsMedia library on the Raspberry Pi box and plays a title in the KidsMedia web app, in Safari.

Files here:

- `KidsMedia.shortcut`: the signed Shortcut (signing mode "anyone"). Open this one.
- `KidsMedia.xml`: the unsigned source of the same Shortcut, for diffing.
- `KidsMediaSetup.shortcut`: the signed second Shortcut, "KidsMediaSetup" (signing mode "anyone"). It helps make the iPad trust the box's certificate: the `/secure` page runs it with a short text (ping, profile, settings, trust or certificate), and run by hand it guides a grown-up through the steps. The name is one word on purpose, so the file name and the name the page calls are the same. See "KidsMediaSetup" below.
- `KidsMediaSetup.xml`: the unsigned source of that Shortcut, for diffing.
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

## KidsMediaSetup

A second Shortcut, `KidsMediaSetup.shortcut` (issue #54). It helps make an iPad trust the box's certificate, so the box's https address works. Tilt and shake need that. Its name in the Shortcuts app is "KidsMediaSetup", the same as its file name.

The name is one word, with no space and no hyphen, on purpose. iOS names an imported Shortcut after its file name, not after the name inside the file. The first build was "KidsMedia Secure Setup" inside and `KidsMedia-Secure-Setup.shortcut` as a file: it imported under the hyphenated name, and the page's call with the spaced name matched nothing (owner's iPad test, 2026-12-09). A word of letters only reads the same in a file name, in the file and in a URL.

iOS does not let a Shortcut install a configuration profile or switch on full trust for a root certificate. Only an MDM can. So the Shortcut opens the right pages, tells the box what ran, and checks the result. The grown-up does the taps. It needs only Shortcuts and Safari, and the box on the same Wi-Fi. The first time, iOS asks whether Shortcuts may use the local network: say OK. It does not use the Console app.

It runs in one of two ways, chosen by the text it is given (the Shortcut Input). Its first actions copy that text into a Text, kept in the variable Mode. Every test below reads Mode. Nothing is shown before the tests.

### Install from an iCloud share link (issue #96)

- The /secure page's Install Shortcut button opens an iCloud share link instead of downloading the file, when `SHORTCUT_ICLOUD.url` in `web/secure-state.js` is set and the page's one probe of icloud.com at load found the internet. While it is empty, or without internet, the file downloads as before.
- Recording: `tools/share-shortcut-icloud.sh` drives the Shortcuts app on the Mac Studio (System Events and the Accessibility API, in the logged-in GUI session) and writes the link and the SHA-256 of `web/ca/KidsMediaSetup.shortcut` into `SHORTCUT_ICLOUD`. Details and the macOS 27 findings: `claudedocs/research/2026-12-11-icloud-share/README.md`.
- Re-share rule: editing a shortcut does not update a link shared earlier, so share it again after any change (each share made a new address in the measured runs). The link needs the internet, so on the Pi's hotspot with no internet the download is used.
### Release steps

1. Generate the XML: `python3 -I shortcuts/dev/gen_secure_setup.py shortcuts/KidsMediaSetup.xml` (the argument is the output path).
2. Validate and sign it (`shortcuts sign --mode anyone`; on macOS 27 the signer reads only an input whose name ends in `.shortcut`, and it cannot write into the project volume, so sign into `/tmp` and copy the result).
3. Save the signed file as `shortcuts/KidsMediaSetup.shortcut` and copy it to `web/ca/KidsMediaSetup.shortcut`.
4. Run `tools/share-shortcut-icloud.sh`. It deletes a library copy named exactly `KidsMediaSetup`, imports the file, shares it (Share, Copy iCloud Link), checks the link with one read-only fetch of Apple's record API, deletes its library copy, checks the link answers again, then records the link and runs `node --test tests/lib.test.mjs`. Flags: `--dry-run` (finds every UI element and changes nothing), `--keep` (leaves the copy in the library), `--no-record`.
5. Bump the build and deploy.

The command clicks in the Shortcuts window for about a minute, so keep hands off the keyboard and mouse (it shows a notification first and restores the front app at the end). It needs Accessibility for the app that runs it (System Settings, Privacy & Security, Accessibility; exit 3 says so). Measured on this Mac (macOS 27.0.1, 2026-12-11): two real runs in a row exited 0 in about 85 s each. Copy iCloud Link raises a sheet ("Create iCloud Link", buttons Cancel and Share) that the command answers; the link then reaches the clipboard about a second later as a URL and as text, and no second dialog appeared. Each run made a different link, so earlier links stay live; the command never presses Stop Sharing. After the library copy was deleted, Apple's record API still answered HTTP 200 with the name `KidsMediaSetup` in both runs, and 20 s later in a separate check. Not tried: opening the link on an iPad. One earlier attempt on this Mac gave no link and the cause is unknown (evidence folder above).

- A test fails when the link is set and the file's SHA-256 differs from the recorded one ("the Shortcut changed: share it again from Shortcuts and update SHORTCUT_ICLOUD"). Details: `docs/web-ui.md`, section "Install Shortcut can use an iCloud share link".

### Run by the /secure page: five text modes

The box's `/secure` page runs the Shortcut with a short text. Each mode shows no alert, asks nothing, and ends in Stop and Output, so the page gets an answer. Four of them do one thing and never wait. `certificate` (issue #84) does the whole install trip in one run and waits twice for the grown-up to come back to Shortcuts. Every mode also tells the box that the Shortcut ran (see "Phoning home" below).

| Text | What it does, in this order | Output |
| --- | --- | --- |
| `ping` | Calls `http://kidsmedia.local/state/v1/setup/seen?step=shortcut`. No alert, no app opens. The page learns that the Shortcut is installed and can reach the box. | `pong` |
| `profile` | Open URL on `http://kidsmedia.local/state/v1/setup/profile`: Safari offers the profile, and the box records the download. Then the same call as in `ping`. | `profile` |
| `settings` | Open URL on `prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested`: Settings, on the install page. Then the same call. | `settings` |
| `trust` | Asks the device what it is (Get Device Details, Device Model), once. A Mac: Open App on Keychain Access, where the certificate's trust is set. An iPad or iPhone: Open URL on `prefs:root=General&path=About`, Settings on the About page. Then, on every device, the same call, then `https://kidsmedia.local/state/v1/setup/seen?step=trust`. | `trust` |
| `certificate` | Calls `http://kidsmedia.local/state/v1/setup/seen?step=shortcut` first, as `ping` does: a box that cannot be reached stops the run here, before anything opens. Then Open URL on `http://kidsmedia.local/state/v1/setup/profile` (Safari offers the profile, and the box records the download itself when Safari fetches it, so there is no new call), then Wait to Return, so Settings does not open before the grown-up has answered Safari. Then the device block of `trust` (below), then one If: a Mac opens Keychain Access, an iPad or iPhone opens Settings at the Profile Downloaded page (`prefs:root=General&path=ManagedConfigurationList/PurgatoryInstallRequested`). Each branch ends in its own Wait to Return. No https trust call, no About page. | `certificate` |

The page calls it like this. The same call, with a text in and a text out, ran from page JavaScript on macOS and on an iPhone in the stopthemadness spike (`claudedocs/research/2026-12-06-shortcuts-roundtrip/findings.md` in that repo):

```
shortcuts://x-callback-url/run-shortcut?name=KidsMediaSetup&input=text&text=ping&x-success=<url>&x-error=<url>
```

When the run ends, Shortcuts opens `x-success` with the output added as `?result=pong`. On an error it opens `x-error` with `?errorMessage=` and `?errorCode=`. The page has to follow these rules:

- Write the name as it is, `name=KidsMediaSetup`: it has no space, so nothing needs encoding. (A name with a space needs `%20`, never `+`. `URLSearchParams` writes `+`, and the scheme does not decode it.) A name that matches nothing makes nothing happen, with no error callback, so a missing Shortcut cannot be told apart by `x-error` alone.
- For `ping`, pass `x-success` and `x-error`. `?result=pong` means installed and able to reach the box. `?errorMessage=` means installed, but the call to the box failed (box off, or Shortcuts not allowed to use the local network). Coming back with neither means the Shortcut is missing.
- For `profile`, `settings` and `trust`, pass neither. Each opens its page first and calls the box after, and either callback would open the page again at once and pull Safari back over the profile prompt or over Settings. Let the page notice the owner's return by itself and ask the box what it has recorded. This is not verified on a device.
- For `certificate`, pass both `x-success` and `x-error`. The first call fails before anything has opened, so `x-error` cannot pull Safari over Settings. `x-success` fires only when the run ends, after the second Wait to Return, so it brings the grown-up back to the page. Without `x-success` the run ends and the grown-up stays in Shortcuts. If the grown-up never comes back to Shortcuts the run stays paused and neither callback fires, so the page keeps its own detection (the box's status route and the trust probe). Not verified on a device.
- Use Safari. It asks "Open in Shortcuts?". Another default browser may swallow `shortcuts://` without a prompt.
- It is a navigation round trip: the page reloads at `x-success`. Keep state in `sessionStorage` or in the return URL. The `x-success` address must be reachable from the iPad (`kidsmedia.local`, not `127.0.0.1`).
- The profile address no longer ends in `.mobileconfig`. Safari decides from the reply's Content-Type (`application/x-apple-aspen-config`), so the box has to send it.
- A Shortcut cannot tell whether a `prefs:` link worked, so these modes have no "Open Settings" fallback button. They open the link and end. The page shows the taps in words.
- Any other text, and no text at all, runs the walkthrough below. The x-callback-url scheme is the page's way into the Shortcut. The `prefs:` links go to Settings and are not callbacks.

### The device gate in `trust`

On a Mac, installing the profile is not enough. The CA lands in the login keychain with its SSL trust set to Unspecified, so the box's https address still fails (measured on macOS 27.2.1: `security verify-cert -p ssl` on the box's certificate gives CSSMERR_TP_NOT_TRUSTED). The grown-up has to open Keychain Access, find KidsMedia Local CA, expand Trust and set Secure Sockets Layer (SSL) to Always Trust. The iPad has its own page for this (Settings > General > About > Certificate Trust Settings), which `trust` already opened.

So `trust` asks the device once (the owner, 2026-12-09: "use shortcut action to determine device type and from there branch to the appropriate methods"). Get Device Details (Device Model) goes into a Text, kept as the variable `Device Model`. `DeviceKind` starts as `iPhone`, becomes `Mac` when the model contains "Mac" and `iPad` when it contains "iPad". One If on `DeviceKind` (Is, against the literal `Mac`) then picks the way in:

- A Mac runs Open App on Keychain Access (`com.apple.keychainaccess`). Keychain Access has no URL scheme, so Open App is the only way in.
- An iPad, an iPhone or any other device takes the Settings About link, the one action `trust` always had, now in the Otherwise branch with its behaviour unchanged.

Both make the same two calls and end in the same Stop and Output `trust`, written once after the If, so the page gets the same answer on every device. `ping`, `profile`, `settings` and the walkthrough do not ask the device. `certificate` asks it too, with the same block (its own Get Device Details, kept as `Device Model` and `DeviceKind`), after the profile and its first Wait to Return. A Mac opens Keychain Access there, the right order on a Mac because Keychain Access shows the CA only once the profile is installed, and the grown-up installs it during that Wait. An iPad, an iPhone or any other device opens Settings at the Profile Downloaded page. Each branch is followed by its own Wait to Return. Not used, on purpose: Run Shell Script and `security add-trusted-cert` (they need Allow Running Scripts and a password prompt), an alert (the page carries the wording), and a System Settings Profiles pane link first (a second app launch and a second undocumented link, and trust is not set there).

### Phoning home

The Shortcut tells the box what ran with plain Get Contents of URL calls, not over SSH (that would put a Pi login on the iPad). The box's state service answers:

| Call | Meaning |
| --- | --- |
| `GET http://kidsmedia.local/state/v1/setup/seen?step=shortcut` | The Shortcut ran on this device. |
| `GET https://kidsmedia.local/state/v1/setup/seen?step=trust` | Trust is on. This call completes only if the certificate is trusted. The reply is JSON, `{"v":1,"recorded":true}`. |
| `http://kidsmedia.local/state/v1/setup/profile` | Serves the profile and records the download (on the GET Safari makes). It is opened in Safari (Open URL), not fetched, by `profile`, the walkthrough and `certificate`. |

Shortcuts has no try and catch, so a failed call cannot be skipped. It stops the run with Shortcuts' own error (or calls the page's `x-error`). Only a transport failure counts: box off, no Wi-Fi, local network refused, certificate not trusted. An HTTP error page such as a 404 is just a reply. So each call sits where a failure does the least harm:

- `ping`, `certificate` and the walkthrough make the call first. In `ping` and `certificate` a failure is the answer: the Shortcut is installed but cannot reach the box. The walkthrough cannot finish without the box, so it stops at once, before the grown-up has done any taps. The first call also brings up iOS's local network question while Shortcuts is in front.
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

A completed https request is the proof that the certificate is trusted, so the Shortcut does not compare the reply with anything: the If only tests that some text came back, on a Text copy of the reply (the reply is JSON, `{"v":1,"recorded":true}`). The Shortcuts Playground reply rule (REPLY_CONTRACT.md) forbids a text test on a URL reply. The four mode tests compare Mode, a Text copy of the typed value the page sends, not a reply, so that rule does not touch them.

Why the Shortcut copies its input into a Text first: Shortcuts stops a run with "Please choose a value for each parameter in this action." for a string test on anything but a Text (measured on a dictionary, REPLY_CONTRACT.md:23-25; the same words come from an empty parameter and from a variable in an If compare field). A run from the Shortcuts app has no input at all, and nothing shows that Shortcuts accepts a string test on that. The first build tested the Shortcut Input itself in four Ifs, the only string tests in the Shortcut that did not read a Text. They were the first tests of every run, so they are the likeliest cause of the "add parameters" error the owner saw on a real iPad (2026-12-09). That is a reading of the plist and of the docs, not a confirmed cause. The Shortcut now holds a Text that contains only the Shortcut Input (the form the stopthemadness spike's proven Shortcut uses), keeps it as Mode, and tests Mode. With no input, Mode is empty and matches no mode, so the run goes on to the walkthrough.

Install: open `KidsMediaSetup.shortcut` in Safari or Shortcuts. It is signed with mode "anyone", the same as `KidsMedia.shortcut`. The imported name is the file name, `KidsMediaSetup`, which is also the name inside the file and the name the page calls.

Known limits:

- Shortcuts has no try and catch. While the certificate is not trusted, Get Contents of URL shows Shortcuts' own error and stops the run. The "Not trusted yet" alert shows only when a reply comes back empty. So the check is a menu choice (a check first would stop a fresh iPad before the guide starts), and an alert before each check says what an error means. The page does not have this problem: it can ask the box what it has recorded.
- The two `prefs:` links are undocumented. Apple documents no link to the profile install screen, and many such links are reported to have stopped working on iOS 18 (not checked here). Settings may open on another page or on its first page. That is why every walkthrough step names the taps and has an "Open Settings" button.
- Wait to Return is meant to resume when you come back to Shortcuts. If the run is lost while you are in Settings, run the Shortcut again and choose "Check secure mode".
- The file holds only these addresses: the two `seen` calls, the profile address and the two `prefs:` links. It holds no key and no certificate, no link to the `/secure` page, and no `shortcuts://` link: the page calls the Shortcut, and the Shortcut never calls anything back.
- `certificate` waits twice with Wait to Return, so a run can be left paused: if the grown-up goes back to Safari by hand instead of to Shortcuts, the run waits and `x-success` never fires. A new tap on the page starts a new run. `trust` still ends in Shortcuts' own error while trust is off (its https call fails); `certificate` makes no https call, so it does not.
- The Console logging of the first build is gone, because the owner's devices have no Console app. That build is in git history (commit `20cfc01`).

After a change, run `python3 -I shortcuts/dev/gen_secure_setup.py shortcuts/KidsMediaSetup.xml`, then validate (`validate-shortcut --target-platform ios`) and sign (`sign-shortcut --name KidsMediaSetup`, or `shortcuts sign --mode anyone`) the XML, and save the signed file as `shortcuts/KidsMediaSetup.shortcut` with mode 0644. The generator is reproducible: its UUIDs are version 5 UUIDs of the build order, not `uuidgen` draws, so two runs write byte-identical XML (a test holds that, and that `KidsMediaSetup.xml` is what the generator writes now). An edit that adds or removes an action moves the UUIDs after it. The signed file is not reproducible: each signing writes a different signature. A copy of the signed file served by the box (for example under `web/`) has to be copied again after each build, under the same name.

## The Shortcuts library command

`tools/shortcuts-lib.sh` manages the Shortcuts library from the command line with the Shortcuts app's own library actions, which the `shortcuts` command does not expose (the 15 actions in `claudedocs/research/2026-12-11-shortcuts-app-actions/`). It runs ONE helper shortcut, `KidsMediaLib`, with `shortcuts run KidsMediaLib --input-path <file> --output-path <file>`. The helper is `shortcuts/dev/gen_lib_helper.py` (output: `shortcuts/dev/lib-helper/KidsMediaLib.xml`; the first argument of the generator is the output path). The generator is reproducible: its UUIDs are version 5 UUIDs of the build order.

| Op | What it does | Measured on this Mac (macOS 27.0.1, Shortcuts 10.0) |
|---|---|---|
| `create <name>` | an empty shortcut | works headless, about 3 s |
| `folder <name>` | a folder | works headless, about 3 s |
| `share <name>` | prints the iCloud link | works headless, about 16 s |
| `delete <name>` | deletes by exact name | works headless, about 15 s |
| `rename <name> <new>` | renames | works headless, about 16 s |
| `move <name> <folder>` | moves into a folder (the folder is given as text) | works headless, about 17 s |
| `attrs get`, `attrs set` | the seven settings, through `tools/shortcuts-attrs.sh` (WorkflowKit in our own process, no helper and no screen) | `get` reads a backup of the library; `set` writes the live library and only for `KidsMedia*` names; `receivesInputFromSearch` is read only. The helper cannot hold the attribute actions: Shortcuts refuses to import it. Evidence: `claudedocs/research/2026-12-12-shortcuts-attrs-direct/README.md` |
| `install [--replace]` | signs the XML and imports the helper (the one Add Shortcut click) | works, about 60 s |
| `doctor` | Accessibility, the helper in the library, a run of `delete` on a name that does not exist | works |

First use: `tools/shortcuts-lib.sh install`. Nothing imports a file without the Add Shortcut click, because no Shortcuts action imports. `--dry-run` before an op prints the payload (`op TAB name TAB arg2 TAB arg3`) and exits before anything touches the library or the screen.

The exact-name guard works twice. The command checks `shortcuts list` for the exact name. The helper then walks Get My Shortcuts, keeps each shortcut whose name Is the given name, counts them, and goes on only when the count Is 1. A name that is missing or that exists twice prints `ERROR:` and changes nothing. Case is not part of the command's check, so the helper's count is the second line of defence.

The alerts. A shortcut run from the command line raises Apple's Privacy alerts, and the helper cannot run without answering them. The watcher (`tools/share-shortcut-icloud.js watch`) starts before `shortcuts run`, ends when the run ends (a stop file) or after 120 s, and then presses Don't Allow on any alert of the helper still open. It presses by role and exact title and only when the alert text names `“KidsMediaLib”`:

- "Allow “KidsMediaLib” to share 1 text item with “Shortcuts”?" (create, folder, rename, move): Allow Once.
- "Allow “KidsMediaLib” to create iCloud link?": Allow Once.
- "Allow “KidsMediaLib” to copy 1 url, 1 text item, and 423 shortcuts to the clipboard?" (the number follows the size of the library): Allow Once.
- "Allow “KidsMediaLib” to delete 1 shortcut?" (buttons Cancel, Delete, Delete Always): Delete, only while a delete runs.

It presses Always Allow only with `--always-allow`, never Delete Always, and never on a delete run (see "Always Allow" below). It also answers a "Create iCloud Link" sheet (Cancel and Share) with Share, but that sheet did not appear in any helper run (see the evidence folder).

`share` leaves the link on the clipboard as a URL item with no plain-text flavour, so `pbpaste` prints nothing. Put in a Text, the link makes Shortcuts load the web page. The command reads the `public.url` flavour, checks it against `^https://www\.icloud\.com/shortcuts/[0-9a-f]{32}$`, and puts the old clipboard text back. Each `share` makes a new link; the command never presses Stop Sharing. A shortcut that sits in a folder is found as well.

Always Allow. The coordinator read the owner's words of 2026-12-12 ("address the create icloud link issue until resolved") as delegating this choice; it is not an owner decision on Always Allow. Scope: the three non-delete alerts of the helper KidsMediaLib only. On 2026-12-12 `--always-allow` pressed Always Allow once for each of: "share 1 text item with “Shortcuts”?" (on a `create` run), "create iCloud link?" and "copy 1 url … to the clipboard?" (on a `share` run). Delete Always was never pressed, and nothing was pressed on any other shortcut. Measured after that (`claudedocs/research/2026-12-12-share-reliability/`):

- The text-item alert stopped: later `create` runs raised no alert, and the second alert of a `delete` run ("share 1 text item and 423 shortcuts") is gone.
- The "create iCloud link?" and "copy … to the clipboard?" alerts came back on the next run with the same four buttons, so `share` still needs the watcher. A `share` run in `--no-press` mode stopped at its 100 s bound on the first alert. Always Allow was not pressed a second time. The Privacy section of KidsMediaLib does list "Allow Create iCloud Link for Shortcut to use" and "Allow Copy to Clipboard to use"; why the alerts return is not known (a guess: Apple asks again for each new link, because the shortcut that is shared is a new one each time).
- Revert: open the helper (`open 'shortcuts://open-shortcut?name=KidsMediaLib'`), choose View > Show Shortcut Details, find the Privacy section and press Reset Privacy (its note says it "will not modify its actions or your data"). Observed on Shortcuts 10.0; Reset Privacy was not pressed, so what it clears is not measured. Hide the pane again with View > Hide Shortcut Details.
- A regenerated and re-imported helper is expected to start with empty approvals (stated in the job brief; not re-measured, because the helper was not regenerated): press Always Allow again after each regeneration, with `tools/shortcuts-lib.sh --always-allow create <name>` (then delete the name), if the quiet `create` and `delete` runs are wanted.

The run log and the flags. `KMLIB_RUN_LOG=<file>` makes every library op append one JSON line: the alerts seen (first and last second, buttons) and the buttons pressed with their second, the clipboard change count before the run, right after it and at the end, whether `public.url` is present and how many reads it took, the helper's exit, the command's exit and the seconds. `--no-press` runs the watcher in observe-only mode (it records and presses nothing; at the end it still presses Don't Allow on an alert left open). `tools/shortcuts-lib.share-runs.sh <runs> <out dir> [create-flag] [share-flag] [delete-flag]` runs create, share, one fetch of Apple's record API and delete by exact name on `KidsMediaLibProbe2` and writes `runs.jsonl`, `run-trace.jsonl` and `links.txt`.

Limits. `create` with `OpenWhenRun` left on opens an editor window that slows the Accessibility scan from seconds to a minute, so the helper sets it to false. No action deletes a folder: a folder made by `folder` stays until it is deleted by hand. `KMLIB_TIMEOUT` (seconds, default 100, at most 115) bounds the helper run. The helper walks all shortcuts for every op except create and folder, which takes about 12 s with 420 shortcuts. After an OS update, run `python3 -I shortcuts/dev/test_lib_helper.py` and `tools/shortcuts-lib.sh doctor`: a Shortcuts update that renames an alert's text or buttons makes the watcher press nothing, and the run stops at its bound with an `ERROR:` line. Evidence and the live test: `claudedocs/research/2026-12-11-shortcuts-lib/`.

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

The same command also checks KidsMediaSetup (sections 12 and 13 of its output; 359 checks, run whatever XML is passed). They cover: the name (one word, the same in the plist and in both file names, and the old hyphenated files gone); the URLs the plist may hold (exactly the two `seen` URLs, the profile URL and the two `prefs:` links, nothing else); no key, no certificate text and no `shortcuts://` link; that no other app (no Console action) is needed; that the Shortcut Input is read in one place only, a Text that holds nothing else, kept as Mode; the five text modes (each tested before anything is shown, each ending in Stop and Output of `pong`, `profile`, `settings`, `trust` or `certificate`, none showing an alert or a menu, and only `certificate` waiting, the compare being Is and not Contains or Begins With, and every call to the box where it should be: first in `ping`, in `certificate` and in the walkthrough, after the Open URL in `profile`, `settings` and `trust`); the parameters Shortcuts needs on every action (no empty parameter, no variable in an If compare field, string and existence tests only on a Text copy, no variable read before it is set, only the parameter keys the working `KidsMedia.xml`, the golden exports or the ToolKit v78 summary show for that action, and the top-level keys of the spike's proven Shortcut); the alert and menu words; Wait to Return after every open; and runs for each input (no input, an empty text, a word that is not a mode, a near miss of a mode, each of the four modes) and for a box that answers, one that answers with no text, one whose https call fails, and one that cannot be reached. The runs use a strict model of "Please choose a value for each parameter in this action.": a string test on no value, or on a list or dictionary, stops the run. A self-test shows the model stops the first build's design (a mode test that reads the Shortcut Input itself) on a run with no input. Every request there is answered by a function in the test; nothing contacts `kidsmedia.local`. They also check that the XML is what `gen_secure_setup.py` writes (UUIDs aside) and that the signed file is an Apple Encrypted Archive. For the device gates in `trust` and in `certificate` they check: exactly one Get Device Details (Device Model) in each of the two modes and none anywhere else; its answer goes only into a Text, kept as `Device Model`; `DeviceKind` is set to `iPhone` first, then by two Contains tests (Mac, iPad); one If on `DeviceKind` (Is, against the literal `Mac`); the Mac branch is one Open App on Keychain Access and nothing else; the Otherwise branch is the Settings Open URL with its old parameters; both branches share the two calls and the Stop and Output after the If; no script action, no `security add-trusted-cert`, no System Settings pane link; no variable in any compare field. The runs ask a Mac, an iPad, an iPhone and devices that say something else (`Mac mini`, `iPad Pro`, `iPod touch`, nothing), with a box that answers, one that is off and one whose https call fails. The runtime answers Get Device Details with `iPad` unless a run says otherwise, so every older run is an iPad run, which makes the old trust runs the regression for the iPad path. Since #84 they also hold the `certificate` text: its exact body (the call, Open URL on the profile, Wait to Return, the device block, one If on DeviceKind with a Wait to Return in each branch, Stop and Output); the same runs on every kind of device (a Mac opens the profile, waits, launches Keychain Access, waits; any other device opens the profile, waits, opens the Settings profile link, waits); a box that is off (the run stops at the first call with nothing opened, and the device is never asked); an untrusted https call (it changes nothing: no https call is made); no https trust call and no About page in any certificate run; that no action in any text mode can ask the grown-up anything (no alert, menu, Ask for Input, Show Result or notification); and that two runs of the generator write byte-identical XML equal to the committed `KidsMediaSetup.xml`.

Last run: 753 checks, 0 failed on `dev/sample` (5 movies, 2 shows, 11 episodes, with a combined file, a null year, a null season number, a null episode number and a title whose path holds `?`). 751 checks, 0 failed on a `library.json` written by the real `tools/build-site.py` from tiny test videos (`dev/make-real-fixture.sh`). 727 checks, 0 failed on `dev/sample` for a build with `RETURN_TO_SHORTCUT = False` and `--no-return`. Before the Secure Setup checks these were 394, 392 and 368; with the first Secure Setup build (a guided walkthrough only), 485, 483 and 459; with the four text modes and the phone-home calls, 549, 547 and 523; with the Text copy of the input, 569, 567 and 543; with the device gate in `trust`, 654, 652 and 628; with the `certificate` text, 753, 751 and 727.

Not tested: import and run inside Shortcuts.app or on a device; Safari opening the link; the callback round trip (the page going to `shortcuts://run-shortcut?name=KidsMedia`, any confirmation Safari asks for first, and Shortcuts starting again); playback in the web app; `.local` name lookup; and how the Shortcuts URL Encode action treats `'`, `(`, `)` and `,` on a device. The test runs both a strict and a lenient encoder; the link is valid with either.

Not tested for KidsMediaSetup (needs an iPad): importing the signed file, and whether the iPad needs "Allow Untrusted Shortcuts" for a file signed with mode "anyone" (expected no, not seen); whether the run by hand now gets past the first tests (the "add parameters" error): the new build holds a Text copy of the Shortcut Input and tests that, and that is the part of the plist the docs point to, not a confirmed cause, so the owner's exact wording and the step it stops on are still needed; whether a Text that holds only an empty Shortcut Input is an empty text on a run from the app; whether Stop and Output imports as written (`WFOutput` as plain text, `WFNoOutputSurfaceBehavior` "Do Nothing": the ToolKit v78 summary types `WFOutput` as text and lists these raw ids, and no export holds the action); whether Open App writes its `WFSelectedApp` app descriptor right (ToolKit names it; no export holds the action); Shortcuts' Local Network permission prompt for the first call to `kidsmedia.local`, and what a refusal does (the call fails; in `ping` the page should get `x-error`); whether a failing Get Contents of URL in `ping` really calls `x-error` with the error message, and whether an unknown Shortcut name calls it (the spike saw a wrong name do nothing and call nothing); whether the page's `ping` really gets `?result=pong` back through `x-success` on this iOS (the spike proved the round trip with another Shortcut, on an iPhone), and whether Stop and Output with "Do Nothing" for nowhere to output leaves that callback alone; whether the call after Open URL in `profile`, `settings` and `trust` completes while Shortcuts is in the background, or only when you come back to it; what the owner sees when the https call in `trust` fails (it fails while trust is off); whether Safari asks "Open in Shortcuts?" on every call; whether Is on Mode matches the text the page sends, and whether a run with no input goes to the walkthrough (and not to a "Stop and Respond" or an input prompt); the Safari profile prompt after Open URL on the new profile address (it ends in `profile`, so the box has to send the profile Content-Type); the Settings steps; both `prefs:` links on iOS 26 (undocumented, unverified); that Open App opens Settings on iPadOS; that Wait to Return resumes after Safari or Settings; and whether Get Contents of URL really fails on an untrusted certificate in the Shortcuts app on that iOS version, and how it fails (an error that stops the run, or an empty reply).

Not tested for the device gate in `trust` (needs a Mac, and an iPad to import it): that Open App launches Keychain Access from a Shortcut that the page's `shortcuts://` link ran (the one thing only a Mac can confirm); that `com.apple.keychainaccess` and the written app descriptor (the same shape as the Settings one) are what macOS Shortcuts expects (no export holds an Open App); what Device Model answers on a Mac, an iPad and an iPhone (the Shortcut expects a word that contains "Mac" on a Mac and one that contains "iPad" on an iPad; any other answer takes the iPad and iPhone path, so a wrong guess opens Settings, as before); that an iPad imports and runs a Shortcut that holds an Open App for an app that exists only on a Mac (that branch never runs there); that `WFDeviceDetail` with the value `Device Model` is what the action writes (the ToolKit v78 summary names the key and lists the value; no export holds the action); what a Mac shows when the https call in `trust` fails while Keychain Access is open (the call comes last and fails while trust is off, as on an iPad, and the grown-up may see Shortcuts' own error); and that the page notices trust once it is set in Keychain Access.

Not tested for the `certificate` text (all device-only; it needs an iPad, and a Mac for its Mac branch): that iOS accepts the chain (Get Contents of URL, Open URL on the http profile address, Wait to Return, Open URL on the `prefs:` link, Wait to Return, Stop and Output); that Safari's profile prompt shows before Settings opens, and that Settings opens at Profile Downloaded; that Wait to Return resumes when the grown-up comes back through the Shortcuts link at the top left of the status bar, after Safari and after Settings, and what a run does when they come back another way; that `x-success` arrives after the second return and `x-error` when the first call fails; that Safari asks `Open in Shortcuts?` once for the whole run; that no Shortcuts privacy prompt (`Allow Once`) appears for the request or the Open URLs (none is expected, because the request sends no data, but it is not measured); the real count of system taps; and, on a Mac, that Safari takes the profile address, that Keychain Access opens after the first Wait to Return, and that the Wait ends when the grown-up clicks back to Shortcuts.
