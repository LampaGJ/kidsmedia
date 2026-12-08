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
| `GET /state/v1/profiles` | none | `{"profiles":[{"id","name","emoji","color"}]}` in creation order |
| `PUT /state/v1/profiles/<id>` | `{"name","emoji","color"}` | the profile record `{"id","name","emoji","color"}` |
| `GET /state/v1/profiles/<id>/state` | none | `{"rev":int,"entries":{key:{"v":..., "at":ms}}}` |
| `POST /state/v1/profiles/<id>/merge` | `{"entries":{key:{"v":...,"at":ms}}}` | the merged state, same shape as `GET`, plus `"clamped":N` |

There is **no delete endpoint**: a profile cannot be removed by a stray tap.
An adult removes one by hand, see [operations.md](operations.md) (State and one
address).

Status codes: 200 ok; 400 bad payload (the `error` says what); 403 cross-origin
write; 404 unknown path or unknown profile; 405 wrong method; 409 a cap was hit
(50 profiles, 5000 entries per profile); 411 no `Content-Length`; 413 body over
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
- You must `PUT` a profile before `GET`ting or merging its state (404 otherwise).

### State entries

Each entry is `{"v": <value>, "at": <integer milliseconds since the epoch>}`.

Keys match `^[a-z]+:[ -~]{1,200}$`: a lowercase kind, a colon, then 1 to 200
printable ASCII characters. Examples:

- `fav:Movies/Up`
- `played:TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4`
- `recent:TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4`, value `{"t":<unix seconds>}`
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

- `profiles.json`: the profile list.
- `profiles/<id>.json`: one file per profile, `{"version":1,"rev":N,"wall":<ms>,"entries":{...}}`.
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
Limits: body 64 KB, 5000 entries per profile, 50 profiles.

## Tests

```bash
python3 -I tools/test_state_service.py
```
