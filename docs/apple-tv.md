# Apple TV hand-off (issue #105)

The player has an Apple TV button. A child taps it, picks an Apple TV, and the film plays on that Apple TV, straight from the
box. The iPad is out of the picture: this is not AirPlay and not screen casting. The box tells Infuse on the Apple TV to open the
film's address, and Infuse pulls the file from nginx (`/media/`, Range requests) on its own.

This page is the box side (Part A). The screens are in [web-ui.md](web-ui.md).

## How it works

```
iPad page --GET /state/v1/atv/devices--> nginx --> tools/state_service.py   (answers from a cache, at once)
          --POST /state/v1/atv/play----> nginx --> state_service.py --nice -n 19--> tools/atv_bridge.py (venv)
                                                                                      |  tools/companion_min.py first, pyatv as the fallback
                                                                                      |  Companion protocol
Apple TV: Infuse opens http://<box address>/media/<path>  <------- launch ------------+
```

Importing pyatv costs 11 to 14 s of CPU on the Pi Zero W, so the bridge avoids it where it can: a scan imports nothing from pyatv
(issue #106, "Slimming" below), and a play runs first on a small Companion client of its own that imports only `cryptography`
(issue #111, "The small Companion client" below). pyatv is the fallback, and it is still what pairs.

- `tools/atv_bridge.py` runs under its own venv, `/opt/kidsmedia-atv/venv` (pyatv 0.18.0 and its 29 dependencies, all prebuilt
  wheels from piwheels, pinned in `tools/atv-requirements.txt`). The venv is outside `/opt/kidsmedia` because `deploy.sh` rsyncs
  that folder with `--delete`.
- `scan --json` lists the Apple TVs (model, not tvOS, decides: a HomePod also says tvOS). `ready` is true only when the pairing
  file holds Companion credentials for that device. It asks the network itself with the standard library (the same multicast DNS
  questions pyatv asks, the same id, name and model rules, and a plain read of the pairing file's JSON), so it never imports pyatv.
  Anything it does not understand (another pairing-file format, a socket error) makes it fall back to the pyatv scan.
- `play` finds the device, checks that Infuse (`com.firecore.infuse`) is installed, wakes a sleeping Apple TV and waits for it
  (a sleeping Apple TV refuses the link: home-control, 2026-12-02), then sends
  `infuse://x-callback-url/play?url=<the film's http URL, percent-encoded>&position=<whole seconds>`. It retries the launch once.
  This is what `atvremote --id <id> --protocol companion "launch_app=<link>"` does in home-control.
- The service guards the bridge (`AtvHub` in `tools/state_service.py`): it validates, builds the URL itself, and takes a lock.

## Contract (same origin, through nginx)

`GET /state/v1/atv/devices` answers at once from a cache:

```json
{ "ok": true, "scanning": false, "scanned_at": "2026-12-12T20:11:20Z",
  "devices": [ { "id": "7E:B5:15:82:42:13", "name": "Projector Apple TV", "model": "Apple TV 4K (gen 2)",
                 "address": "192.168.68.80", "ready": true, "reason": null } ] }
```

- `reason` is `"not_paired"` when `ready` is false. The id is opaque; the page sends it back unchanged.
- The cache lives 120 s. An empty or older cache starts one background scan, and the old list is served meanwhile.
- `?refresh=1` asks for a new scan. A refresh while a scan runs returns that same scan (never two at once). A refresh within 20 s of
  a finished scan returns the cache with `scanning` false, because the page asks on every press of the button and a scan still holds
  the box's one core (about 4 s now, about 20 s before #106, and about 20 s again if the scan falls back to pyatv). `scanning` goes
  false in the same instant the list is replaced.
- Any other `refresh` value is HTTP 400. A page on another site (`Sec-Fetch-Site: cross-site`) may not ask for a refresh (403).

`POST /state/v1/atv/play` with exactly `{ "id": "...", "path": "<the app's media path>", "position": 123.4 }` (`position` may be left
out; it means 0):

- Accepted: `{ "ok": true, "device": "Projector Apple TV" }`. That means the Apple TV accepted the launch.
- Refused: `{ "ok": false, "error": "<code>", "message": "<plain words>" }`. HTTP status is 200 for every code except
  `bad_request` (400). A cross-origin POST is 403, a bad body is 400 with `{"error": ...}` as everywhere in `/state/`.

| code | meaning |
| --- | --- |
| `bad_request` | wrong body shape, a bad id, a bad `position`, or a path that is not a plain relative `.mp4` or `.m4v` path under the media root |
| `not_found` | the id is not in the last scan, or the film is not on the box |
| `not_paired` | the Apple TV has no credentials (the popup's "Not set up") |
| `unreachable` | no route to it, the connection failed, the helper is not installed, or the Apple TV refused the link twice |
| `infuse_missing` | Infuse is not installed on that Apple TV |
| `busy` | another launch is running; one at a time |
| `timeout` | the helper did not finish in 45 s and was killed |

nginx gives these two routes a 60 s read timeout (the rest of `/state/` keeps 15 s) in both site files.

## What it costs on a Pi Zero W (measured 2026-12-12)

Raw numbers: `claudedocs/research/2026-12-12-apple-tv-handoff/` (the install, the scan) and
`claudedocs/research/2026-12-12-atv-play-latency/` (where the time of a play goes, #108).

| | |
| --- | --- |
| install (one time) | 30 wheels, no compile; venv 75 s, `pip install` 391 s (peak 142 MB), 63 MB on disk |
| importing pyatv | 11 to 14 s, 47 MB peak (aiohttp, pydantic and the protocol modules); 17 s with a cold page cache |
| one scan | about 4 s as a bare process, 11 MB peak (was 20 to 23 s, 48 MB, before #106); the pyatv fallback still costs 20 s |
| a play, by phase, on a quiet box (3 runs on the Projector, #108) | import 9.5 to 9.75 s, find 0.10 to 0.12 s, connect 0.24 to 0.30 s, app list 0.02 to 0.05 s: 10.0 to 10.3 s up to the launch. Wake (up to 12 s when the Apple TV sleeps) and launch were not measured: nothing may wake or launch a real Apple TV in a probe |
| the same import on a busier box | 15.8, 20.1 and 18.3 s in three runs a few minutes earlier (the owner had just played a film to another Apple TV from the box; the cause was not established) |
| the service itself | 20 MB resident; a play process adds about 46 MB while it runs |
| the imports a small Companion client would need (#111) | 0.48 to 0.51 s, 15 MB: X25519, Ed25519, ChaCha20-Poly1305 and HKDF-SHA512 from `cryptography` (`probe_crypto.py`) |
| a play on the small client, by phase, the Projector asleep (1 run, #111) | import 0.65 s (the module and `cryptography`; compile included, no `.pyc` yet), find 0.04 s, connect 0.25 s (sleep state 0.01 s), app list 0.02 s: 0.96 s up to the launch. The same process, start to end: 3.18 s. Peak resident 24.9 MB. Wake and launch not measured |
| pyatv, same Apple TV, same state, two minutes earlier (#111) | import 11.15 s, find 0.21 s, connect 0.44 s (sleep state included), app list 0.03 s: 11.9 s up to the launch; peak resident 50.3 MB |
| what every play pays besides its steps (no device, #111) | Python start 0.3 s, compile of `atv_bridge.py` 0.35 s (a main script is compiled on every run), `import asyncio` 1.2 s |

So a tap on a film takes about 10 s to reach the launch step, and that is the import and nothing else: connect and app
list together take about 0.3 s, and the find takes 0.1 s (not the 4 s of `FIND_SECONDS`: pyatv's lookup of one address returns when
the host answers, and the constant is only its ceiling). Issue #111 is the fix for the import: a small Companion client that imports
only `cryptography`. The page shows a spinner meanwhile. A play request cancels a running
scan, because one core cannot import pyatv twice and still answer in time. The two limits are `ATV_SCAN_TIMEOUT_S` (40) and
`ATV_PLAY_TIMEOUT_S` (45) in `tools/state_service.py`. They stay where they were because they have to cover the fallbacks (the pyatv
scan, and the play with the full import), which cost what they always cost.

**The 160M memory limit of the unit is not enforced on this box.** The kernel runs with `cgroup_disable=memory` in `/proc/cmdline`,
so `MemoryMax=160M` has no effect and `systemctl show -p MemoryCurrent` says "[not set]". The numbers above are resident sizes read
from `/proc/<pid>/status` and `smaps_rollup`. The service plus one play process is about 67 MB resident, of 437 MB in the box.

## The log line of a play (issue #108)

The bridge writes one line of numbers on stderr after a play, and after a refusal up to where it stopped
(`{"phases":{"import":9.59,"find":0.1,"connect":0.25,"apps":0.02,"wake":0.0,"launch":0.4}}`). It holds no id, address, url or
credential. The service reads the end of that stderr, lets only the six
phase names with plain numbers through, and logs one line:

```
atv: play sent to 7E:B5:15:82:42:13 in 12.4 s (import 9.6, find 0.1, connect 0.3, apps 0.0, wake 0.0, launch 0.4)
atv: play to 7E:B5:15:82:42:13 refused: infuse_missing (exit 1) after 10.2 s (import 9.6, find 0.1, connect 0.3, apps 0.0)
```

`N s` is the service's own clock from the start of the bridge to its answer, so the gap between N and the sum is the process start
and exit. Read it with `journalctl -u kidsmedia-state | grep "atv: play"`. The first real play after this lands shows where the
wake and the launch put their time.

## The small Companion client (issue #111)

The owner asked: "could we just rewrite what we need from pyatv instead of using the entire library?" `tools/companion_min.py` is
that: the Companion steps one play needs, ported from pyatv 0.18.0 (MIT; the notice, and which pyatv file each part follows, are at
the top of the module). It imports the standard library, and `cryptography` through `load_crypto()`. Pairing stays with pyatv.

**What a play needs, in order** (the pyatv file is in the module's header):

| step | on the wire |
| --- | --- |
| open the connection | TCP to the Companion port the scan found |
| pair-verify | `PV_Start` / `PV_Next` frames, X25519 and Ed25519 with the stored credentials, then ChaCha20-Poly1305 keys (HKDF-SHA512) for every later frame |
| introduce | `_systemInfo`, `_touchStart`, `_sessionStart`, `TVRCSessionStart`, `_tiStart` and the `_iMC` interest event: the same requests, in the same order, as pyatv's `connect()` |
| sleep state | `FetchAttentionState` (1 is asleep) |
| app list | `FetchLaunchableApplicationsEvent`: is `com.firecore.infuse` there |
| wake, only when asleep | `_hidC` with the wake button (13), then ask the sleep state every 0.5 s for up to `WAKE_SECONDS` |
| launch | `_launchApp` with `_urlS`: the same deep link as before (`deep_link`), byte for byte |
| close | `_sessionStop`, `_touchStop`, `_tiStop`, then the socket |

Why the introduction is pyatv's whole sequence: the first version sent only `_systemInfo`, `_sessionStart` and `TVRCSessionStart`, and
the Projector (asleep) took 2.5 s to answer `FetchAttentionState` (connect 3.25 s). With pyatv's whole sequence the same read took
0.01 s (connect 0.25 s). `claudedocs/research/2026-12-12-atv-minimal-client/raw/` has both runs.

**The fallback rule.** The small client runs first when the lookup by address (`lean_lookup`) found the Apple TV and its Companion
port, and the pairing file has credentials for it. Any failure **before the launch frame is written** starts the old paths: pyatv
with only Companion, then the full pyatv. That covers a refused pair-verify, a timeout, a credential string it cannot read, an
answer it does not understand, and a module that does not load. pyatv then gives the verdict (`not_paired` and the others), so a
refusal costs the old time. One answer comes from the small client itself: an app list without Infuse is `infuse_missing`.

**No double launch.** Once the launch frame is written there is no fallback and no second send after a timeout or a lost connection,
because the film may already have started. An explicit error reply from the Apple TV (it answered, nothing launched) is sent again
once after 3 s. After that:

| what happened after the launch frame | answer |
| --- | --- |
| error reply twice | `unreachable`, "the Apple TV refused the link twice" |
| no reply in 10 s | `timeout` |
| the connection dropped | `unreachable` |
| the 42 s budget ends | `timeout` |

The client sets `launch_written` just before the frame goes to the socket (`tools/companion_min.py:543`), the bridge refuses a
fallback after that even if the module asks for one (`tools/atv_bridge.py:789`), and the tests count the launch frames the fake Apple TV
receives. The old path still retries the launch on a timeout; that is how #105 shipped and it was left alone.

**Which path ran.** Read the phase line (`journalctl -u kidsmedia-state | grep "atv: play"`): `import` near 0.5 s means the small
client, near 10 s means pyatv (the small client stepped aside, or the lookup found no Companion port).

**Numbers (Pi Zero W, the Projector asleep, quiet box, 2026-12-12).** In the cost table above. Up to the launch the play costs about
1 s in its own phases and 3.2 s as a whole process, against 11.9 s and about 14 s (adding the same 2 s of start, compile and
`import asyncio`) with pyatv. Of the 3.2 s, `import asyncio` is 1.2 s and compiling the bridge 0.35 s. Only the real wake and the
real launch are unmeasured. Only one run of the final version was made: the brief allowed 3 connections to a real Apple TV in
total, and they went to the first version, to pyatv in the same state (the A/B) and to the final version.

**Run the read-only probe** (connects, reads the sleep state and the app list, closes; the code has no path to a wake or a launch):

```
# from the Mac: a scratch copy on the box, so nothing is deployed
ssh <box> 'sudo -n mkdir -p /srv/state/atv-min-spike'
scp tools/companion_min.py tools/atv_bridge.py <box>:/tmp/
ssh <box> 'sudo -n install -o kidsmediastate -m 644 /tmp/companion_min.py /tmp/atv_bridge.py /srv/state/atv-min-spike/'
ssh <box> 'sudo -n -u kidsmediastate nice -n 19 /opt/kidsmedia-atv/venv/bin/python -I /srv/state/atv-min-spike/atv_bridge.py probe --id <id> --address <ip>'
ssh <box> 'sudo -n rm -rf /srv/state/atv-min-spike /tmp/companion_min.py /tmp/atv_bridge.py'
```

It prints one JSON line (`state`, `apps`, `infuse`, `detail` seconds, `peak_rss_kb`) and the phase line on stderr; after a deploy use
`/opt/kidsmedia/tools/atv_bridge.py`. `claudedocs/research/2026-12-12-atv-minimal-client/probe_runs.py` repeats it and times the
whole process. Each run is one connection to the Apple TV.

**Run the first real launch** (with the owner present and saying go: it wakes the Apple TV if it sleeps and starts the film). After
a deploy, tap play on the page, or on the box:

```
sudo -n -u kidsmediastate nice -n 19 /opt/kidsmedia-atv/venv/bin/python -I /opt/kidsmedia/tools/atv_bridge.py play \
  --id <id> --address <ip> --url http://<box address>/media/<encoded path to a real film>.mp4 --position 0
```

Read the phase line it writes on stderr: `import` near 0.5 s and a `wake` number show the small client did the wake and the launch.
If the Apple TV does not wake or the launch is refused, nothing falls back (the frame was sent): the answer says so, and the fix is in
the small client's wake or launch frames (they are byte-identical to pyatv's in the tests; a real Apple TV has not yet seen them).

## The warm launcher was built, measured and removed (issue #108)

The idea: start one helper process when the popup opens, so the 10 s import happens while the person is still choosing. It was built
(commits `5935e24`, `df0eb85`, `d9c7f46`, since reverted; they stay in the history) and measured on the box:

- The helper is ready 9.4 to 10.5 s after it starts when it runs alone, and 14 to 16 s after the list request when the scan runs beside
  it. A tap earlier than that (the usual case: the list shows after about 4 s) finds it still importing and takes the ordinary path.
- The page polls the list only while a scan runs, so the 45 s idle limit starts a few seconds after the popup opens; a later tap finds
  the helper gone.
- It costs 10 s of niced CPU on the core that also streams the film, and 47 MB while it waits, every time a popup opens after a quiet 45 s.

So it helps only a slow tap and costs a process and a pipe protocol that must never double-launch. A small Companion client that
imports only `cryptography` (issue #111, built: 0.65 s measured, 25 MB) removes the import for every tap, so the launcher was dropped in
its favour. The numbers are in `claudedocs/research/2026-12-12-atv-play-latency/`.

## Skipping the find was measured and not built (issue #108)

The plan was to build the pyatv config from the unicast lookup's record and skip the 4 s find. The find does not take 4 s: the
lookup by address took 0.03 to 0.16 s and pyatv's scan of one address 0.06 to 0.20 s in eight runs, so the saving is about 0.1 s,
against the 3 s that would have justified it. `FIND_SECONDS` stays as the ceiling.

## Slimming (issue #106, measured 2026-12-12)

Evidence and method: `claudedocs/research/2026-12-12-atv-slim/`. Where the 14 s goes: it is CPU on a 1 GHz ARMv6 core, not disk.
All 1096 `.py` files in pyatv's venv have a `.pyc`, and Python reads them. About 767 modules load, mostly aiohttp, pydantic,
protobuf, zeroconf, requests and pyatv's own protocol modules.

- **Scan, no pyatv.** `atv_bridge.py` sends the same multicast DNS questions as pyatv, parses the answers with the standard library,
  applies the same id, name and model rules, and reads the pairing file's JSON for `ready`. The three real Apple TVs came back as
  the same JSON as the pyatv scan, field for field and in the same order (`raw/lean-scan-real-lan-*.json`, run twice). It listens at
  least 2.5 s, at most 4 s, and stops once the list has not changed for 1.5 s. A pairing file in another format, or any socket
  error, falls back to the pyatv scan.
- **Play, Companion only** (now the second step: the small client of #111 runs first). The bridge finds the Apple TV with a unicast
  question to the address the service sends (`--address`), then imports only the Companion protocol through a stand-in parent package. Any failure before the connect falls back to the full
  import. This saves about 1 s of the import (12.0 s to 10.9 s, median of five interleaved runs). The bridge also ends with
  `os._exit` after flushing its output, so the process no longer spends about 3 s winding down after the launch (about 1.8 s now).
- **Not proven:** a real play. The launch path is tested against a stub only. The box has pairings for the Projector and Basement
  Apple TVs since 2026-12-12, but nothing has been played yet. The owner's first real play shows whether the Companion-only path
  connects; if it does not, the fallback runs the old path.

## Turning it on (the owner, two commands)

1. `./deploy.sh --provision` builds the venv (about 8 minutes the first time; later runs skip it), installs the new nginx and
   service files and restarts the state service. Provisioning continues if the venv cannot be built; it prints a warning.
2. `tools/atv-credentials.sh copy-from <user@host-of-the-Pi-that-already-paired>` copies that Pi's `~/.pyatv.conf` to the box.
   Or pair fresh: `tools/atv-credentials.sh pair <id>` (the id is in the player's list or in `atvremote scan` output), then type the
   PIN the Apple TV shows. Run both on the Mac.

**Reading the PIN without the remote (measured 2026-12-12).** Xcode on the Mac already knows every Apple TV that was ever paired
with it, so `xcrun devicectl device capture screenshot --device "<name>" --destination <file>.png` takes a screenshot of that TV
(`xcrun devicectl list devices` names them). Start `tools/atv-credentials.sh pair <id>`; when it prints "Enter PIN on screen:" the
TV shows "Authenticate, your authentication code is:" and four digits; a screenshot shows them and you type them in. The capture
fails while the TV sleeps or its HDMI output is off ("Display reports zero-sized native size"); a pairing wakes the TV, which took
up to 25 s for the Basement one. A tvOS keyboard (a "Password" field) left open on the TV hides the PIN screen: press Back on its
remote first. The PNG is 4K and about 19 MB, so shrink it before looking at it (`sips -Z 1400 -s format jpeg in.png --out out.jpg`).

**Pinned for a reason:** `tools/atv-requirements.txt` holds `srptools==1.0.1`. srptools 2.0 made an argument keyword-only that pyatv
0.18.0 passes positionally, so a pairing with 2.0 fails after the PIN with "SRPClientSession.__init__() takes 2 positional
arguments but 3 were given". Playing does not use SRP. `tools/test_atv_requirements.py` fails if the pin moves to 2.x.

The file lands at `/srv/state/pyatv.conf`, owner `kidsmediastate`, mode 600. It is never printed. `./deploy.sh --verify` then runs
the read-only checks (the venv, a real scan, the endpoint). Nothing in the checks plays a film.

**To undo:** delete that one file (`ssh <box> sudo rm /srv/state/pyatv.conf`). Every Apple TV then reads "Not set up" and no launch
is possible. To remove the helper entirely, also delete `/opt/kidsmedia-atv`.

## The hotspot

When the box runs its own hotspot (`10.42.0.1`), no Apple TV is on that network, so the scan finds none and the page says so. The
Apple TV must be on the same network as the box. The URL uses the box's own address on the route to that Apple TV
(`ip route get <tv address>`), never a `.local` name.

## Security

- The play endpoint launches only a file under the media root, on an Apple TV that has credentials. It accepts no URL, no app and
  no scheme: the body is exactly `id`, `path`, `position`, and the server builds `http://<box address>/media/<encoded path>`.
- `path` must be relative, already normal, with no `.`, `..`, empty or dot-prefixed segment, no backslash or control character,
  end in `.mp4` or `.m4v`, and resolve (symlinks included) to a real file inside the media root, outside any dot-folder.
- `id` must match a strict pattern and be in the last scan. `position` must be a finite number and is clamped to 0 and above.
- The bridge runs as a list of arguments, never through a shell, with a clean environment, in its own process group (killed on the
  deadline), without the lock or the listening socket (`close_fds`; a probe test and a long-lived-child test in
  `tools/test_state_atv.py` cover the lock bug in home-control `docs/thx-clip.md`).
- The pairing file is read only by the bridge, never by the service, never logged, never saved by the bridge. Logs hold the device id
  and an outcome, never the URL.
- This is the same trust as the rest of `/state/`: any device on the box's network can call it. A cross-origin browser write is
  refused (the existing `Origin` check).

## Tests and checks

- `python3 -I tools/test_companion_min.py` (the small client: OPACK, TLV8, frames and the pair-verify frames against golden fixtures
  from pyatv 0.18.0, every command frame, every fallback, no second launch; against `tools/fake_apple_tv.py` on loopback). It needs
  only `cryptography`; without it the crypto tests skip with a message. `tools/test_companion_min_live.py` needs pyatv 0.18.0
  (a venv: `uv pip install pyatv==0.18.0 srptools==1.0.1 cryptography`) and checks the client against pyatv itself: 3000 seeded OPACK
  values, the fixtures rebuilt by `claudedocs/research/2026-12-12-atv-minimal-client/gen_fixtures.py`, and the client against pyatv's
  own `server_auth`.
- `python3 -I tools/test_atv_bridge.py` (the bridge, a stub in place of pyatv, and the small client against the fake Apple TV) and `python3 -I tools/test_state_atv.py` (paths,
  ids, the URL, every error code, the cache, the lock, descriptors, HTTP). `bash tools/atv-credentials.test.sh` (fake files and a
  fake ssh only).
- `verify/check-all.sh` has an "apple tv hand-off" section (read-only).
- To run the bridge by hand on the box: `sudo -u kidsmediastate nice -n 19 /opt/kidsmedia-atv/venv/bin/python -I
  /opt/kidsmedia/tools/atv_bridge.py scan --json`.

## Proven on a real Apple TV, and what is still open

Proven on 2026-12-12 (the owner played a film from the iPad to the Projector Apple TV: "started at right place and left player yes"):
the Companion launch reaches Infuse, Infuse starts at the iPad's place, and the iPad's player closes onto the page it came from. The
per-play address change (`KIDSMEDIA_ATV_CACHE_BUST=1`) stays off because it was not needed. The service did not log which import
path ran (Companion-only or the full fallback) for that play; the phase line above shows it from the next play on.

Still open:

- **The small client has not woken or launched a real Apple TV** (#111). Its pair-verify, sleep-state read and app list were read
  against the Projector (3 connections, no wake, no launch), and its wake and launch frames equal pyatv's byte for byte, but the
  first real wake and launch is still to be done with the owner present ("Run the first real launch" above), one Apple TV after the
  other (the Projector, then the Bedroom, which is also #110).
- **The wake and the launch were never timed** (the probe stops after the app list; nothing may wake or launch a real Apple TV in a
  probe). The wake can take up to 12 s. The first real play after the phase line is deployed shows both.
- **A film the iPad had not played, sent to the Bedroom Apple TV, did not start** (issue #110): the service logged "play sent", Infuse
  was installed, and the cause is not known. Home-control found that Infuse keys its resume history by the URL text and kept resuming at
  its own place even with `position=0` (2026-11-26), which may bear on it.
- **Infuse's own resume** with `position=0` is as home-control found it; the cache-bust switch above is the tool if it matters.
