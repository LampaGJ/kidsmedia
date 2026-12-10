# State API

Issue [#14](https://github.com/LampaGJ/kidsmedia/issues/14). The Pi holds the
favourites, the recently played list, watched marks and preferences **per
profile**, so they are the same on every device and on every address
(`http://kidsmedia.local`, `http://192.168.x.x`, `http://10.42.0.1` on the
hotspot). Browser `localStorage` cannot do that: it is per origin.

The service is `tools/state_service.py` (one file, Python standard library
only), run by `kidsmedia-state.service` as the user `kidsmediastate`. It
listens on `127.0.0.1:8081` and nginx proxies `/state/` to it. Everything below
is the URL as a browser sees it, with the `/state` prefix. The service also
accepts the same paths without the prefix (that is what nginx sends it).

Every reply is JSON with `Cache-Control: no-store`. A failure is
`{"error": "..."}` with a 4xx or 5xx status, never HTML and never a stack
trace. If the service is restarting, nginx answers `503
{"error":"state service unavailable"}`; retry in a few seconds.

Writes (`PUT`, `POST`) are refused with 403 when the request carries an
`Origin` header that differs from `Host`, so another website cannot write to
the box. A `fetch()` from the app itself always passes. Send a
`Content-Length` (every browser and curl does).

## Endpoints

| Method and path | Body | Reply |
|---|---|---|
| `GET /state/v1/health` | none | `{"ok":true,"version":1,"profiles":N}` |
| `GET /state/v1/whoami?fp=<fingerprint>` | none | `{"profile":{"id","name","emoji","color"},"created":bool,"via":"mac"\|"fp"\|"new"}`: **which profile is this device** (see below) |
| `GET /state/v1/profiles` | none | `{"profiles":[{"id","name","emoji","color"}]}` in creation order |
| `PUT /state/v1/profiles/<id>` | `{"name","emoji","color"}` | the profile record `{"id","name","emoji","color"}` |
| `GET /state/v1/profiles/<id>/state` | none | `{"rev":int,"entries":{key:{"v":..., "at":ms}}}` |
| `POST /state/v1/profiles/<id>/merge` | `{"entries":{key:{"v":...,"at":ms}}}` | the merged state, same shape as `GET`, plus `"clamped":N` |
| `POST /state/v1/profiles/<to>/adopt` | `{"from":"<id>"}` | the merged state of `<to>`; an adult tool, see "Adopt" |
| `GET /state/v1/magic/presets?video=<path>` | none | `{"video":"<path>","keyframes":[{"t":seconds,"preset":{...}}]}`, `[]` when none: the **shared** magic-mode scene presets of one video (see "Magic presets") |
| `PUT /state/v1/magic/presets?video=<path>` | `{"keyframes":[{"t":seconds,"preset":{...}}]}` | the stored list, same shape as `GET`; replaces the whole list |

There is **no delete endpoint**: a profile cannot be removed by a stray tap.
Nothing is ever deleted: a profile that has to go is moved to
`/srv/state/kidsmedia/archived/`. An adult does it by hand, see
[operations.md](operations.md) (State and one address).

## Who is this device (`whoami`)

Every device is one user, and nobody chooses or creates anything. The app calls
`whoami` once at start and uses the `profile.id` it gets for every other call.

```bash
curl -s "http://kidsmedia.local/state/v1/whoami?fp=iPad%7CiPadOS%2018%7C820x1180%7C2x%7Cen-GB%7CEurope%2FLondon"
# {"profile":{"id":"d-a1100aa714","name":"iPad","emoji":"\ud83d\udc28","color":"#2ec4b6"},"created":true,"via":"new"}
```

`fp` is required, once, percent-encoded: 1 to 200 printable ASCII characters
(anything else is a 400). It is the device's fingerprint, built by the client
from device properties only (no random value, nothing that differs between
Safari and the home-screen app, nothing tied to the address in the bar). The
client puts the device kind first: `iPad`, `iPhone`, `Mac`, `Android`, `Windows`
or `Device`, because the first word becomes the profile's name ("iPad", then
"iPad 2" for a second distinct device of that kind). A page on another site
(`Sec-Fetch-Site: cross-site`) gets a 403. The reply is never cached.

**Resolution, first hit wins:**

1. **MAC.** nginx passes the caller's address as `X-Real-IP`. The service trusts
   that header only when the connection comes from `127.0.0.1` (nginx itself),
   and looks the address up in the Pi's ARP table (`/proc/net/arp`) to get the
   device's MAC address, with no help from the client. A profile that already
   holds that MAC is returned (`"via":"mac"`), and the fingerprint is added to
   it if new.
2. **Fingerprint.** Otherwise the profile whose fingerprint matches is returned
   (`"via":"fp"`) and the newly seen MAC is added to it. This is what carries a
   device from one network to another: iOS "Private Wi-Fi Address" uses a
   different MAC on each Wi-Fi network (and may rotate it), so the iPad on the
   home Wi-Fi and the same iPad on the KidsMedia hotspot have different MACs
   but the same fingerprint.
3. **New.** Otherwise a device profile is created (`"via":"new","created":true`):
   id `d-` plus the first 10 hex of `sha256(fp)` (so a lost state folder or a
   rebuilt Pi gives the same id back), name from the first word of `fp`, and an
   emoji (12 to choose from) and colour (8) picked from the hash. If that id is
   taken (a twin, below), the id mixes in the MAC.

If the MAC matches one profile and the fingerprint another, the MAC wins and
the fingerprint is added to the MAC's profile. Each profile keeps at most 6 MACs
and 6 fingerprints; the oldest is dropped. The address and MAC are never
logged and never sent back.

**The MAC is ignored** when: the address has no ARP row (a client reached
through a router has none, which is correct: the MAC would be the router's),
the row is incomplete or all zero, the MAC is the default gateway's, or the same
MAC answers for more than 3 addresses (a router or proxy-ARP device). The
fingerprint then decides alone.

**Limits, honestly.**

- *Twins.* Two devices with an identical fingerprint (same model, same
  settings) are told apart by MAC, so they get separate profiles as long as each
  is first seen on a network where its MAC is visible and the other is
  currently visible there too (a device that is in the Pi's ARP table under
  another MAC is not the device asking). A twin's first appearance on a **new**
  network, with a new MAC and the same fingerprint, is attached to the first
  twin's profile. The adopt tool or a rename fixes that.
- *Rotating MACs.* A device whose MAC changes on a network it has not been seen
  on keeps its profile through the fingerprint. If its fingerprint also changed
  (an OS update changes the version, say), it becomes a new profile; adopt
  merges it back.
- *Address reuse.* None: nothing here depends on an IP address staying the same,
  the address is only used to look up the MAC at the moment of the call.

**Housekeeping.** Profiles have a hidden `kind`: `device` (made by `whoami`) or
`shared` (made with `PUT`, and the old `family` profile). The limit is 200
profiles. When it is reached, the device profile with the oldest activity is
moved to `archived/` (never a shared one) instead of refusing; a device profile
idle for 400 days is archived the same way, checked on `whoami`. A device that
comes back after 400 days is not archived: its own `whoami` counts as activity.
If the cap is full of shared profiles, `PUT` and `whoami` return 409.

## Adopt (an adult tool, curl only)

When one person's two fingerprints should be one profile (a new OS version
changed the fingerprint, a twin got attached to the wrong profile), or to merge
back after a mistake:

```bash
curl -s -X POST http://kidsmedia.local/state/v1/profiles/<to>/adopt \
  -H 'Content-Type: application/json' -d '{"from":"<id>"}'
```

All of `<id>`'s entries are merged into `<to>` with the normal merge rule, an
alias `<id>` to `<to>` is recorded (so a client still using `<id>`, and the
fingerprint that used to create it, now resolve to `<to>`), `<id>`'s files are
moved to `archived/`, and `<to>`'s merged state is returned. A refused request
(unknown id, same id, a cap) changes nothing. Same `Origin` check as other
writes. There is no undo; the archive keeps the old files, see operations.md.

Status codes: 200 ok; 400 bad payload (the `error` says what); 403 cross-origin
write or cross-site `whoami`; 404 unknown path or unknown profile; 405 wrong method; 409 a cap was hit
(200 profiles with no device profile left to archive, 5000 entries per profile, the preset store's 2000 videos or 4 MiB); 411 no `Content-Length`; 413 body over
64 KB; 500 storage error; 503 service restarting.

### Profiles

- `id`: lowercase `[a-z0-9-]`, 1 to 24 characters, chosen by the client (a slug
  of the name works). `PUT` creates it or updates it; the order in the list is
  creation order and does not change on update.
- `name`: 1 to 24 characters, no control characters, no `<` or `>`. Render it
  as text, never as HTML.
- `emoji`: one emoji (one grapheme), at most 8 bytes in UTF-8. The first
  character must not be ASCII.
- `color`: `#rrggbb`; stored lowercase.
- A body with missing or extra fields is a 400.
- You must `PUT` a profile (or get one from `whoami`) before `GET`ting or merging its state (404 otherwise).
- `PUT` on an existing profile changes only name, emoji and colour; the app does not need `PUT` at all, devices get their profile from `whoami`.

### State entries

Each entry is `{"v": <value>, "at": <integer milliseconds since the epoch>}`.

Keys match `^[a-z]+:[ -~]{1,200}$`: a lowercase kind, a colon, then 1 to 200
printable ASCII characters. Examples:

- `fav:Movies/Up`
- `played:TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4`
- `recent:TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4`, value `{"t":<unix seconds>}`
- `pos:TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4`, value `{"t":<seconds in>,"d":<duration seconds>}`: where the
  player stopped, in whole seconds. The web app writes it every 10 s of playing time and on pause, close, end and page hide. A file
  counts as finished when `t >= 0.95 * d` or `d - t <= 60`; the app then writes `played:<path>` and resets `pos` to `{"t":0,"d":d}`
  (not a tombstone, so the duration stays known). Started means `t >= 10`. It uses the same path encoding as `played:`.
- `pref:sort:tv`, `pref:ui`

A path with a character outside printable ASCII (an accent, say) needs the
client to encode that character before it goes into a key. Use the same
encoding for the same path every time, or two devices will write two keys.

Values: `null`, `true`/`false`, a number, a string up to 200 characters, or a
flat object of up to 8 members whose values are those scalars (member names
`[A-Za-z0-9_.-]{1,32}`). Anything else is a 400. A request is all or nothing:
one bad entry rejects the whole body and nothing is stored.

## Merge rule

Per key, the entry with the greater `at` wins. On equal `at`, the entry whose
value has the greater canonical JSON string wins (keys sorted, no spaces,
compared as Unicode strings). So a tie never depends on arrival order.

- A **deletion** is an entry with `"v": null` (a tombstone). It wins like any
  other entry, so a later write can bring the key back. Tombstones are kept for
  90 days and then dropped.
- The merge is idempotent and commutative. `rev` goes up by one only when
  something actually changed, so an unchanged merge returns the same `rev`.
- Send an empty `entries` object to just pull the full state.
- The reply is the server's merged state. Replace the local copy with it, so
  the local `at` values match the server's (see Clock below).

### Clock

The server never trusts a client's `at` blindly. An `at` further than 60 s
ahead of the server clock is stored as server now + 60 s, and the reply counts
those entries in `"clamped"`. A device with a clock a year ahead therefore
cannot win every conflict for a year. Because the stored `at` is lowered, the
client should take the entries from the reply, not keep its own.

The Pi has no battery clock, and on its own hotspot there is no NTP, so after
a power cut its clock can be hours or days behind. The service guards against
that: it records the server time in each state file it writes, and while the
wall clock reads earlier than the newest recorded time it counts on from that
recorded time instead. New writes therefore never lose to older entries
because of a stale Pi clock. The Pi stamps no `at` of its own: it only compares
and clamps what clients send.

### When a cap is hit

At 5000 entries a profile refuses new keys with 409 (existing keys still
update). Expired tombstones are dropped first. A client that records a
`recent:` entry per episode should keep only the latest N and let the older
ones go as tombstones; tombstones count as entries for 90 days.

## Setup progress (`/v1/setup/*`, issue #54)

The `/secure` page walks a device through three steps that a web page cannot
see by itself: the Shortcut ran, the certificate profile was downloaded, https
is trusted. The Pi sees the requests, so it records three facts per calling
device and the page polls them. The device is the one `whoami` uses (the MAC
from ARP for a directly attached client, else the client IP nginx passes in
`X-Real-IP`); the key never appears in a reply or in the log.

| Method and path | Reply |
|---|---|
| `GET /state/v1/setup/status` | `{"v":1,"shortcut":bool,"profile":bool,"trusted":bool,"at":{"shortcut":ms\|null,"profile":ms\|null,"trusted":ms\|null}}` for the calling device |
| `GET /state/v1/setup/profile` | the bytes of `<web root>/ca/KidsMedia-Local-CA.mobileconfig`, `application/x-apple-aspen-config`, `Cache-Control: no-cache`, no `Content-Disposition`. A `GET` records `profile`; a `HEAD` does not. 404 JSON when the file is missing |
| `GET /state/v1/setup/profile.crt` | the same for `KidsMedia-Local-CA.crt`, `application/x-x509-ca-cert`; never records |
| `GET` or `POST /state/v1/setup/seen?step=shortcut` | records `shortcut`; reply `{"v":1,"recorded":true}` |
| `GET` or `POST /state/v1/setup/seen?step=trust` | records `trusted` only when nginx sent `X-Forwarded-Proto: https`; over http the reply is `{"v":1,"recorded":false}`, because a request that arrived over http proves nothing about trust |

- Who records what: the profile download records `profile` itself; the
  Shortcut (Get Contents of URL, which sends no `Origin`) calls `seen?step=shortcut`;
  the page calls `seen?step=trust` over https once https works.
- Any other `step`, a missing `step` or a repeated `step` is 400. Unknown
  `/v1/setup/*` paths are 404.
- `seen` accepts `GET` and `POST` and skips the Origin/Host check that guards the
  profile writes, because it changes no profile data. A `POST` body is ignored but
  still bound by the 64 KB limit.
- The web root is the env var `KIDSMEDIA_WEB_ROOT`, default `/opt/kidsmedia/web`.
- Memory only: nothing is written to disk, and nothing about setup appears in
  the profile files or the snapshots. An entry is forgotten 24 hours after its
  last write; at most 64 devices are kept (the one written longest ago goes
  first). A service restart forgets everything, which is fine: the page just
  asks the owner to redo a step. The log line for a record is `setup: <step> recorded`.

## Magic presets (`/v1/magic/presets`, issue [#88](https://github.com/LampaGJ/kidsmedia/issues/88))

Magic mode (the wand in the player, [#51](https://github.com/LampaGJ/kidsmedia/issues/51))
lets a child save a cutout look for a point in a video. The owner's ruling, 2026-12-10:
**shared, anyone can save**. So this is the one piece of state that is **not per
profile**: one list of keyframes per video file, read by every profile and every
device, and any caller may replace it. Playback applies the latest keyframe at or
before the current time and re-applies after a seek; that is the client's job
(#89), the service only stores the list.

```bash
H=http://kidsmedia.local
V=$(python3 -c 'import urllib.parse as u; print(u.quote("TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4", safe=""))')

curl -s "$H/state/v1/magic/presets?video=$V"
# {"video":"TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4","keyframes":[]}

curl -s -X PUT "$H/state/v1/magic/presets?video=$V" -H 'Content-Type: application/json' \
  -d '{"keyframes":[{"t":20,"preset":{"label":"Dots","values":{"cutout":{"enabled":true}}}},
                    {"t":0,"preset":{"label":"Space helmet","values":{"frame":{"x":0.35,"y":0.4,"width":0.3,"height":0.6}}}}]}'
# {"video":"...","keyframes":[{"t":0,"preset":{...}},{"t":20,"preset":{...}}]}      sorted by t
```

**`video`** (query parameter, required, exactly once, percent-encoded with
`encodeURIComponent`): the library path the player holds, the same string as in
`pos:<path>` and `played:<path>` (`Movies/Up.mp4`), not the `/media/...` URL.
1 to 512 characters; no control characters, no backslash; every `/`-separated segment
non-empty and not `.` or `..` (so no leading `/`, no `/media/` prefix, no trailing `/`).
`..` inside a name (`Wait... what.mp4`) is fine. Non-ASCII is fine (UTF-8 in the URL);
a percent-escape that is not valid UTF-8 is a 400. The path is only a key, never opened
as a file. Anything else: 400.

**Body** (`PUT`): exactly `{"keyframes":[...]}`, a full replacement. Last write wins and
there is no merge, the same as the profile entries: two devices saving at once leave
one device's whole list, never a mix. An empty list removes the video from the store
(the previous copy stays in `.prev` and the daily snapshot; see Storage).

**Keyframe**: exactly `{"t":<number>,"preset":<object>}`.

- `t`: seconds into the video, a number (integer or decimal) from 0 to 86400
  inclusive. Not a string, not a boolean, not negative (`-0.0` included), not `NaN` or
  `Infinity` (those are not JSON; `1e999` is out of range).
- **Order and duplicates.** The client may send keyframes in any order; the service
  **sorts them by `t`** and returns and stores them sorted (the sort loses nothing).
  Two keyframes with the same `t` (`5` and `5.0` count as the same) are a **400**, not
  de-duplicated: a silent last-one-wins would drop a look the child thought was saved.
- At most **64 keyframes** per video.
- `preset`: a non-empty JSON object, at most **2048 bytes** serialised (compact, sorted
  keys, ASCII). Shallow: member names `[A-Za-z0-9_.-]{1,32}`, at most 16 members per
  object, at most 4 levels of nested objects, leaves are `null`, booleans, numbers
  (integers up to 2^53, finite) and strings up to 200 characters. **No arrays.** The
  service checks the shape and size, not the cutout schema: the client parses a preset
  with cutout's own `SettingsPreset` schema when it reads one, and drops one that fails.
  Sizing: cutout's `SettingsPreset` is `{label, values:{cutout, filters, frame,
  segmenter}}` (3 object levels, 27 settings that are numbers, booleans or short strings,
  plus a label); with all four groups it is 477 bytes measured, 825 with 17-digit floats
  everywhere, so 2048 is four times the real thing. 64 real presets are about 32 KB,
  inside the 64 KB body limit.
- Members of a preset come back sorted by name, the same before and after a restart.

**Store caps**, enforced on write: **2000 videos** with at least one keyframe, and
**4 MiB** for the whole file. A `PUT` that would cross either gets **409** and changes
nothing. (409, not 507: the service uses 409 for every cap, see "When a cap is hit".)
Replacing or emptying a video that is already stored is always allowed at the cap, and
so is shrinking one, so a full store can always make room. Real use is a few KB per
video; 2000 videos with one small keyframe each came to 187 KB in the run for #88.

**Status codes**: 200 (`GET`, `PUT`, including a `PUT` that changes nothing, which
writes nothing and keeps the file as it is); 400 any validation failure above, with
`{"error":"..."}` naming the rule and the keyframe (`keyframes[2].preset ...`), or an
invalid or missing `video`, or a body that is not valid JSON (duplicate keys count as
not valid); 403 a cross-origin `PUT` (same `Origin` rule as every write); 405 any other
method (`Allow: GET, PUT`); 409 a store cap; 411 no `Content-Length`; 413 body over
64 KB; 500 storage error. A `GET` for a video with no keyframes is 200 with `[]`, not 404.
A request is all or nothing, and the reply to a `GET` comes from a store that was
validated when each list was written and again when the file was loaded.

## Examples

Replace `kidsmedia.local` with the Pi's IP if you like; the answers are
identical, which is the point.

```bash
H=http://kidsmedia.local

curl -s $H/state/v1/health
# {"ok":true,"version":1,"profiles":0}

curl -s -X PUT $H/state/v1/profiles/mia \
  -H 'Content-Type: application/json' \
  -d '{"name":"Mia","emoji":"🦊","color":"#ffd23f"}'

curl -s $H/state/v1/profiles
# {"profiles":[{"id":"mia","name":"Mia","emoji":"🦊","color":"#ffd23f"}]}

NOW=$(( $(date +%s) * 1000 ))
curl -s -X POST $H/state/v1/profiles/mia/merge \
  -H 'Content-Type: application/json' \
  -d "{\"entries\":{\"fav:Movies/Up\":{\"v\":true,\"at\":$NOW},
        \"recent:Movies/Up\":{\"v\":{\"t\":$(date +%s)},\"at\":$NOW}}}"
# {"rev":1,"entries":{...},"clamped":0}

# Unfavourite: a tombstone
curl -s -X POST $H/state/v1/profiles/mia/merge \
  -d "{\"entries\":{\"fav:Movies/Up\":{\"v\":null,\"at\":$(( NOW + 1000 ))}}}"

curl -s $H/state/v1/profiles/mia/state          # pull
curl -s -X POST $H/state/v1/profiles/mia/merge -d '{"entries":{}}'   # pull via merge
```

(The JSON reply carries `\uXXXX` escapes for non-ASCII; any JSON parser turns
them back into the emoji.)

## Storage

Under `/srv/state/kidsmedia` (the ext4 state partition, owned by
`kidsmediastate`, mode 0750):

- `profiles.json`: the profile list, with each device profile's fingerprints and MACs, and the adopt aliases.
- `archived/`: profiles moved out by the cap, the 400-day rule or adopt: `<id>.profile.json` (the record) and `<id>.json` (the state).
- `profiles/<id>.json`: one file per profile, `{"version":1,"rev":N,"wall":<ms>,"entries":{...}}`.
- `magic-presets.json`: the shared magic-mode presets, `{"version":1,"rev":N,"videos":{"<video path>":[{"t":..,"preset":{..}}]}}`.
  One file for all videos, not one per video: the cap keeps it small (a few KB per video, 4 MiB at most), and a
  single file means one snapshot and one rsync entry. `rev` goes up by one per change.
- `*.prev`: the version before the latest write of that file.
- `snapshots/<yyyy-mm-dd>/`: a copy of everything, taken on the first write of
  each UTC day (the state as it stood before that write); the last 14 days are
  kept.

Every write goes to a temp file in the same directory, is fsynced, renamed over
the old file, and the directory is fsynced, all before the reply, so a power
cut leaves the old file or the new file, never half of one. If a file is still
found corrupt at start, it is renamed `<name>.corrupt-<unix time>` and the
service restores the `.prev` copy, then the newest daily snapshot that has a
valid copy, then starts that profile empty. It never exits over a bad file.
`magic-presets.json` follows the same ladder, and a file that breaks the rules
(an unsorted list, an empty list, an array in a preset, a bad path) counts as
corrupt, so a bad file is never served. The snapshot copies it too (it is in the
state directory, so the rsync backup in operations.md covers it).
Limits: body 64 KB, 5000 entries per profile, 200 profiles, 2000 videos with
64 keyframes each and 4 MiB in the presets file.

## Tests

```bash
python3 -I tools/test_state_service.py
python3 -I tools/test_state_setup.py   # the /v1/setup/* routes
python3 -I tools/test_state_magic.py   # the /v1/magic/presets routes
```
