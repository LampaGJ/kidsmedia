# KidsMedia UI sounds (issue #32, Phase A)

Whimsical, kid-safe sound effects for every UI event, picked from `/Volumes/Process/Sound Effects`, trimmed, loudness-matched and encoded for the web app. Nothing under `web/` changed except the new folder `web/audio/sfx/`; the UI agent wires the clips later (Phase B).

Open `listen.html` in this folder to audition every pick and alternate (it points at `../../../../web/audio/sfx/`, so open it from the repo checkout).

## Result (re-measured from the files on disk)

- Events covered: 18 of 18 requested (tap on a poster, long press start, long-press menu open, menu choose, favorite on and off, sort change, search open, close and key, footer toggle, page forward and back, show or movie opened, Play, fullscreen enter, error, recents tap).
- Clips: 18 picks in `web/audio/sfx/` and 36 alternates (2 per event) in `web/audio/sfx/alt/`.
- Bytes: picks 91,679 B; picks plus alternates 266,005 B (limit 2 MB). The PWA only needs to cache the picks.
- Length: every clip under 1.2 s (longest 1.0 s, an alternate); picks run 0.12 to 0.70 s, and 12 of 18 picks are 0.5 s or shorter.
- Loudness of picks: -20.4 to -19.9 LUFS integrated, true peak at most -3.0 dBTP. All 54 clips: -22.2 to -19.9 LUFS, true peak at most -3.0 dBTP.
- Format: mono, 48 kHz, AAC-LC 64 kbit/s in `.m4a` (plays in iOS and iPadOS Safari), no metadata.

## Picks

| Event | When | Pick (library file) | Length | LUFS | dBTP | Alternates |
|---|---|---|---|---|---|---|
| `tap-poster` | Tap on a poster | Xylophone Single Note E | 0.42 s | -20.1 | -4.8 | Temple Block Hit 06; Xylophone Single Note D |
| `long-press-start` | Long press begins (the hold) | Slide Whistle Short 01 | 0.39 s | -20.1 | -9.0 | Violin Pluck Pitch Rise 05; Guitar Plink Slide 05 |
| `long-press-menu-open` | Long-press menu opens | Boing Box 05 | 0.62 s | -19.9 | -7.9 | Boing Box Short Hit 07; Wet Squoosh Pop 09 |
| `menu-choose` | Menu choice made | Cowbell High Damp 01 | 0.30 s | -20.1 | -4.5 | Pizzicato One Shot; Xylophone Chord C 01 |
| `favorite-on` | Favorite switched on | Xylophone Flam C 01 | 0.50 s | -20.0 | -7.3 | Violin Pluck Pitch Rise 05; Xylophone Chord C 01 |
| `favorite-off` | Favorite switched off | Xylophone Flam F | 0.50 s | -20.1 | -6.6 | Slide Whistle Short 03 (reversed); Cowbell Mid 1 Damp 01 |
| `sort-change` | Sort order changed | Guitar Plink Slide 05 | 0.50 s | -20.1 | -6.1 | Violin Pluck Slide 01; Wind Whistle Zip 02 |
| `search-open` | Search opens | Slide Whistle Short 04 | 0.50 s | -20.0 | -9.4 | Violin Short Pitch Slide 01; Wind Whistle Zip 02 |
| `search-close` | Search closes | Slide Whistle Short 02 (reversed) | 0.43 s | -20.0 | -10.2 | Wind Whistle Swoosh 02; Gloop Hit 03 |
| `search-key` | A key typed in search | Pizzicato One Shot | 0.12 s | -20.2 | -3.0 | button-3; Temple Block Hit 06 |
| `footer-toggle` | Footer toggle (TV Shows or Movies) | Temple Block Hit 04 | 0.25 s | -20.4 | -3.4 | Gloop Hit 06; Temple Block Hit 05 |
| `page-forward` | Page transition forward | Wind Whistle Zip 06 | 0.45 s | -20.1 | -5.3 | Wind Whistle Zip 03; Wind Whistle Zip 07 |
| `page-back` | Page transition back | Wind Whistle Swoosh 02 | 0.70 s | -20.1 | -10.8 | Wind Whistle Zip 06 (reversed); Gloop Hit 07 |
| `item-opened` | Show or movie opened | Boing Box 09 | 0.55 s | -20.0 | -8.3 | Boing Box 08; Saw Ploink |
| `play-pressed` | Play pressed | Zoink 02 | 0.50 s | -20.0 | -8.8 | Zoink 01; Boing Box Short Hit 01 |
| `fullscreen-enter` | Fullscreen enter | Wind Whistle Zip 09 | 0.60 s | -20.0 | -8.2 | Wind Whistle Zip 08; Slide Whistle Up Down 01 |
| `error` | Error or nothing found | Boing Box Short Hit 03 | 0.70 s | -20.0 | -5.5 | Gloop Hit 07; Guitar Slide Down 02 |
| `recents-tap` | Soft tap on a recents tile | Soft Chime | 0.70 s | -19.9 | -11.1 | Temple Block Hit 01; Cowbell Mid 1 Damp 01 |

Source paths, sha256 of every source file, trims and one-line reasons: `events.json`. Per-clip measurements of the encoded files: `measurements.json`.

## Method

1. Read the library `CLAUDE.md` and the tag manifest `hashtag_tags_manifest.json`. The `#cartoon` tag (629 files) is dominated by the Sony "Vintage Cartoon" collection (boing box, gloop, zoink, slide whistle, xylophone notes, temple block, cowbell, plucked strings, whistle zips). Those fit "whimsical" and are short and dry, so the picks come from there. `Sound Effects/button-N` clicks and beeps were measured but are plain mechanical clicks, so only one appears (an alternate for the typed key). Tags `#scream`, `#explosion`, `#gunshot`, `#alarm`, `#baby` were not used.
2. Audition by measurement (no listening was possible): `analyze.py` reads each candidate and reports duration, onset, the live length (time above peak minus 30 dB), peak, and a rough pitch contour (zero-crossing rate per window), which separates rising from falling slides and short blips from long tails.
3. `plan_events.py` holds the pick table (stem, trim length, reason), resolves each stem to exactly one library file, hashes it, and sets the trim start from the measured onset minus 15 ms. It writes `events.json`.
4. `make-sfx.sh` (calls `make_sfx.py`) reads `events.json` and, for each clip: checks the source sha256, trims, converts to mono 48 kHz, reverses it where the table says so (only to make a falling version of a rising slide), applies a 5 ms fade in and a 20 ms fade out, sets the gain to -20 LUFS, limits to a true peak of -3 dBTP, and encodes AAC 64 kbit/s with bit-exact flags. Loudness is measured with ffmpeg `ebur128` on the clip padded with 1 s of silence each side, because a clip under 400 ms is shorter than one R128 block. The reported numbers come from decoding the final `.m4a`. If the AAC decode overshoots -3 dBTP the limiter ceiling is lowered and the clip is re-encoded.
5. `gen_listen.py` writes `listen.html` from the two JSON files.

Regenerate everything: `bash make-sfx.sh` (needs the library mounted and an ffmpeg with the native `aac` encoder), then `python3 -I gen_listen.py`. Two runs produced identical sha256 for all 54 clips. Progress goes to `reports/.progress/ui-sfx.json`.

## Notes for the UI agent (Phase B)

- Loudness is matched on purpose, so use gain in the UI for hierarchy: about 0.5 for `search-key` and `recents-tap`, 1.0 for the rest.
- `page-forward` and `page-back` are a rising and a falling whistle; `favorite-on` and `favorite-off` are a rising and a falling xylophone pair; `search-open` rises and `search-close` falls. Keep each pair together if you swap alternates.
- Clips begin about 15 ms before their first audible sound, so they can fire on `pointerdown` with no added latency.

## Gaps and cautions

- Nobody listened to these. Picks are chosen by file name, tags and measured shape, so audition `listen.html` before wiring.
- `Pizzicato One Shot` (picks for `search-key`, alternate for `menu-choose`) carries a `#gunshot` tag in the library manifest, a mislabel of a plucked string (0.38 s source, tonal pitch contour 1450 to 900 Hz). Audition it; alternates exist for both events.
- Short percussive clips (temple block, cowbell, key tick) are peak-limited, so a few sit up to 0.4 LU under -20 LUFS; `alt/footer-toggle-2` is 22.2 LUFS for the same reason.
- The reversed clips (`favorite-off` alt 1, `search-close`, `page-back` alt 1) are a deterministic ffmpeg `areverse`; the source files are unchanged.
- Probe budget: about 17 reads, greps and ffprobe scans before the first clip.

## Shake event (issue #38, added 2026-12-09)

Event `shake`: a child shakes the iPad hard, the zany sound plays, then a random video starts. One pick and four alternates, longer than the tap sounds because it is the big moment. Nobody listened to these; audition `listen.html` (last block, "Violent shake").

| File | Source (library) | Length | Why | LUFS | dBTP |
|---|---|---|---|---|---|
| `web/audio/sfx/shake-zany.m4a` (pick) | Sony Vintage Cartoon, Slide Whistle Up Down 02 | 1.55 s | Slide whistle that swoops up, wobbles and falls | -20.0 | -9.6 |
| `alt/shake-zany-1.m4a` | Warner Bros Disc 0001 `ad83` (list 83:01, jaw harp bouncing) | 1.95 s | Three springy boing bounces | -20.1 | -3.5 |
| `alt/shake-zany-2.m4a` | Sony, Saw Wobble 05 | 1.40 s | Wobbling saw tone, dies away | -20.0 | -10.8 |
| `alt/shake-zany-3.m4a` | Sony, Boing Box High 02 | 1.30 s | High boing, drops and rings out | -20.0 | -3.3 |
| `alt/shake-zany-4.m4a` | Warner Bros Disc 0001 `ad77` (list 77:01, wooden sprong) | 1.70 s | Ruler twang that buzzes down | -20.1 | -3.3 |

- LUFS and dBTP use the house method (clip padded with 1 s of silence each side), from `measurements.json`. A plain `ebur128` on the unpadded file reads -19.1, -19.7, -20.1, -22.3 and -22.0 LUFS for the pick and alternates 1 to 4 (peaks unchanged), because the decaying tails fall outside whole 400 ms blocks; alternates 3 and 4 may sound about 2 LU softer.
- Added bytes: 69,550 B (pick 13,858 B). Only the pick needs to be in the PWA cache.
- Candidates, exclusions and the Warner Bros track mapping: `shake-candidates.md`. No file is named for a rubber chicken or a kazoo, so the picks are the slide whistle, spring, boing and wobble family.
- Tooling changes: `plan_events.py` takes optional `fade_out` and `start` per clip and a `FILE_STEM` map (the shake clips are named `shake-zany`, not `shake`); `make_sfx.py` takes an optional list of events (`python3 -I make_sfx.py shake`) to build only those and merge into `measurements.json`. The 18 existing events regenerate unchanged (`events.json` first 18 entries identical, no existing `.m4a` touched).

### Shake pool (owner follow-up, 2026-12-09)

Owner: "search for other options and lets use them all and pick at random". The app plays one random clip from a pool on each hard shake. The pool is `web/audio/sfx/shake/` (17 clips `shake-01.m4a` to `shake-17.m4a` plus `pool.json`). Members 1 to 5 are byte-for-byte copies of the five first clips (`shake-zany.m4a`, `alt/shake-zany-1..4.m4a`, which stay where they are); 6 to 17 are new. Nobody listened to these; audition `listen.html` (the shake block lists all 17 and has a Random button).

| # | Source | Length | Character | LUFS | dBTP |
|---|---|---|---|---|---|
| 01 | Sony, Slide Whistle Up Down 02 | 1.55 s | slide whistle up, wobble, down | -20.0 | -9.6 |
| 02 | Warner Bros disc 1 `ad83` (jaw harp bounces) | 1.95 s | three springy bounces | -20.1 | -3.5 |
| 03 | Sony, Saw Wobble 05 | 1.40 s | wobbling saw tone | -20.0 | -10.8 |
| 04 | Sony, Boing Box High 02 | 1.30 s | boing that rings out | -20.0 | -3.3 |
| 05 | Warner Bros disc 1 `ad77` (wooden sprong) | 1.70 s | ruler twang | -20.1 | -3.3 |
| 06 | Warner Bros disc 2 `129` (bonk and rubber horn) | 0.85 s | honk, squeaks up | -20.1 | -3.0 |
| 07 | Sound Ideas 1020 track 11 (kazoo, downward slide) | 1.20 s | kazoo, falling | -20.0 | -7.5 |
| 08 | Sound Ideas 1020 track 30 (party horn, one blow) | 1.95 s | party-blower toot | -20.0 | -7.7 |
| 09 | Sound Ideas 1014 track 24 (ahooga, one blast) | 1.15 s | old-car honk | -20.4 | -4.9 |
| 10 | Warner Bros disc 2 `149` (accordion accent) | 1.50 s | squeezebox swoop | -20.0 | -13.3 |
| 11 | Warner Bros disc 2 `173` (rapid popping) | 2.00 s | six bloopy pops | -20.1 | -3.4 |
| 12 | Warner Bros disc 1 `ad83` (big springy bouncing) | 1.45 s | one long boing-oing, rising | -20.0 | -8.0 |
| 13 | Sony, Comedic Rising Whirl 01 | 2.00 s | wobbly rising whirr | -20.1 | -4.8 |
| 14 | Sony, Zoink 03 | 0.77 s | quick falling zoink | -20.0 | -7.9 |
| 15 | Sony, Boing Box 10 | 1.50 s | falling boing, wobbles | -20.0 | -5.0 |
| 16 | Sound Ideas 1028 track 48 (slide whistle, down, slow) | 2.45 s | long slide whistle, falling | -20.0 | -11.2 |
| 17 | Sound Ideas 1028 track 48 (slide whistle, up, slow) | 2.45 s | long slide whistle, rising | -20.0 | -12.8 |

- Mix: rising 12, 13, 17; falling 07, 14, 15, 16; bouncing 02, 12; wobbling 03, 13, 15; honking 06, 08, 09; popping 11; twang 05; swoop 01, 10.
- LUFS and dBTP: house method (padded with 1 s of silence), from `measurements.json`; every clip is within 0.4 LU of -20 and at most -3.0 dBTP, nothing needed an exception. A plain unpadded `ebur128` reads 0.2 to 2.3 LU different for decaying clips (03, 04, 05, 15 run softer: -20.1, -22.3, -22.0, -22.1); the pool therefore may not feel perfectly level.
- Size: 17 clips 245,611 B plus `pool.json` 1,244 B (limit 600 KB). Only the pool needs to be in the PWA cache; the five originals stay for the `shake: 'shake-zany.m4a'` mapping.
- `pool.json`: `{"files": [...], "count": 17, "lufs": {...}, "true_peak_dbtp": {...}, "complete": true, "stage": 1}`.
- Near-duplicate check (`dedupe.py`; `segment.py` finds the sounds inside the long Warner Bros and Sound Ideas tracks; method: 50 ms loudness and pitch contours resampled to 24 points, plus length ratio): one pair failed (Boing Box 10 and Boing Box Short Hit 05, envelope 0.87, pitch 0.69, length 0.94), so Short Hit 05 was dropped. Closest remaining pairs: 04 and 05 (both decaying rings, different timbre), 06 and 09 (two honks, rubber against klaxon).
- Cautions: Warner Bros disc 2 and Sound Ideas members are located by their position in the vendor `List.pdf` track, so which listed item a clip is was inferred from the order and the silences (checked against the track length and item count where possible), not heard. Brightest clips (squeaky honk 06 rises to about 3 kHz, kazoo 07 and ahooga 09 around 1.5 to 2.7 kHz): turn them up on an iPad before approving. Library tags are wrong for some files (`ahooga` is tagged `#explosion`, kazoo `#crash#hit`, 1014 track 23 `#laugh`); the clips used contain none of that.
- Rebuild: `python3 -I plan_events.py && python3 -I make_sfx.py shake && python3 -I gen_listen.py`.
