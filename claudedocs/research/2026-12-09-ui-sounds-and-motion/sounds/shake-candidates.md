# Shake sound: candidates considered (issue #38)

Nobody listened to these. Choice is by file name, library tags, the Warner Bros `List.pdf` description (where the file name is only `adNN`), duration, level and a zero-crossing pitch contour (`analyze.py`, `/tmp` profile scripts reading 100 to 250 ms windows). About 12 reads, greps and analysis runs before the first clip.

Library tags use the manifest `hashtag_tags_manifest.json`. Not found by name in the library: rubber chicken, kazoo (no file is named for either). Excluded on kid-safety or fit: anything tagged `#scream`, `#explosion`, `#gunshot`, `#alarm`, `#baby`; every `Comedy Vocals` file (human voice: Bronx Cheer, Raspberry, Sloop Poink, squawks); Warner Bros `ad78` (contains "vocal boing"); Warner Bros `ad37` (crazy and zany reaction, may hold voices); the 18 existing picks.

## Top 10, in rank order

| # | Candidate (library path) | Tags | Source length | Used length | Why it ranked here | Result |
|---|---|---|---|---|---|---|
| 1 | `Sony/Vintage Cartoon/Musical Elements/Slide Whistle Up Down 02` | `#cartoon#vintage#instrument#music` | 1.71 s | 1.55 s | Slide whistle that rises to about 1.7 kHz, wobbles and falls to about 600 Hz over 1.46 s of live sound; the classic zany swoop, long enough to be the big moment | PRIMARY |
| 2 | `Warner Bros/Disc 0001/ad83` (list 83:01 "slow jaw harp bouncing") | `#cartoon#instrument` | 32.12 s | 1.95 s from 0.415 s | Three springy boing bounces, then its own silence at 2.375 s, so the cut is clean; no voice | alt 1 |
| 3 | `Sony/Vintage Cartoon/Hits & Tones/Saw Wobble 05` | `#cartoon#vintage#hit#tone` | 2.76 s | 1.40 s | Steady 540 Hz saw tone that dies away slowly (-7 dB to -24 dB over 1.4 s); a wobbly woo-woo | alt 2 |
| 4 | `Sony/Vintage Cartoon/Hits & Tones/Boing Box High 02` | `#cartoon#vintage#hit#tone` | 4.26 s | 1.30 s | Pitch 1120 to 1380 Hz then down to 645 Hz and a long ring-out; a spring that will not sit still | alt 3 |
| 5 | `Warner Bros/Disc 0001/ad77` (list 77:01 "vibrating wooden sprong") | `#impact#wood#cartoon` | 10.80 s | 1.70 s from 0.385 s | Ruler-on-the-desk twang that rises to 1.2 kHz and buzzes down; first item of a 10.8 s track, the rest is a "fast boings buzz by" that only rises and stops hard | alt 4 |
| 6 | `Sony/Vintage Cartoon/Hits & Tones/Comedic Rising Whirl 01` | `#cartoon#vintage#hit#tone` | 3.92 s | not used | Slow rise from 255 Hz to over 1 kHz with wobbles; fits "zany" but ramps in over 0.4 s and holds full level to the end, so it needs a hard cut; also unknown timbre | not chosen |
| 7 | `Sony/Vintage Cartoon/Foley/LoFi Cuckoo Series 02` | `#cartoon#vintage#foley` | 1.83 s | not used | Several quick cuckoo calls at 600 to 1450 Hz; funny but a lo-fi bird and the level drops 20 dB across the clip | not chosen |
| 8 | `Sony/Vintage Cartoon/Drums & Percussion/Dull Wood Hit Bounce 04` | `#impact#wood#hit#vintage` | 1.09 s | not used | Bouncing wooden bonks, but pitch is 100 to 300 Hz, which a tablet speaker barely plays | not chosen |
| 9 | `Sony/Vintage Cartoon/Hits & Tones/Zoink 03` | `#cartoon#vintage#hit#tone` | 0.88 s | not used | Falling zoink 945 to 345 Hz; same family as the `play-pressed` pick (Zoink 02), so it would sound like a repeat | not chosen |
| 10 | `Sony/Vintage Cartoon/Foley/Comedy Motor 05` | `#cartoon#vintage#industrial#foley` | 2.45 s | not used | Sputtering comedy motor, 2 s of stop-start bursts at -26 to -38 dB with gaps near silence; quiet, patchy and a motor reads as harsh | not chosen |

Also looked at and set aside: `Slide Whistle Up Down 01` (already alternate `fullscreen-enter-2`), `Slide Whistle Long 01/02` (peak -26 to -29 dB, 14 s files, no clear short section), `Violin Glissando Slide 06` (0.44 s lead-in), `Plunger Ploink Metal 01..06` (0.2 to 0.4 s of live sound, too short for the big moment), `Boing Box Higher 01..07` (thin, 2 to 2.5 kHz), `Toy Ratchet Noisemaker` (clicking noise), `Metal Toy Gyroscope`, `Droney Buzz`, `Comedy Boink Motor`, `LoFi Motor Whir Down` (long, motor and drone).

## Warner Bros mapping used

`Warner Bros/List.pdf` (the vendor database printout) lists items by CD track (`83:01`); file `adNN` is CD track NN, and one file holds every index of its track. Check: `ad83` is 32.12 s and the list gives 6 s + 10 s + 9 s of jaw-harp and springy bouncing, with silences found by `silencedetect` at 5.47 to 8.60 s and 18.2 to 21.0 s. `ad77` is 10.8 s: the list gives "vibrating wooden sprong" (77:01, 3 s) then "fast boings buzz by" (77:02, 3 s), and the level profile shows a decaying twang from 0.4 to 2.7 s and a rise from 5.75 to 8.0 s.

# Wider search for the pool (owner follow-up, 2026-12-09)

Budget 12 probes (each a batched command); used 10: library tree listing; Sound Ideas `List.pdf` keyword grep; Warner Bros `List.pdf` grep (discs 2 to 5); manifest name and tag search; level and silence segmentation of Warner Bros disc 2, then of Sound Ideas tracks; pitch and level profiles of Sony candidates and the chosen Warner Bros spots; Sound Ideas 1028 and 1011 list grep; segmentation of 1028 track 48; Warner Bros disc 3 to 5 grep. Still nobody listened.

## What the searches found nothing for

- File names in the 4,142-file manifest, zero hits for: rubber, kazoo, honk, bike horn, slip, trombone, whoopee, pogo, jack-in-the-box, xylophone slide, harp gliss, cartoon run, giggle. The single `chicken` hit is `Sony/Animals/Chicken Clucks`, a real chicken (not a rubber chicken, not used). `bicycle` hits are Sound Ideas bicycle riding and bell tracks (not zany). `plunger` hits are Sony Plunger Ploink 01 to 06 (0.2 to 0.4 s of live sound, too short). `bubble` has one hit (underwater bubbles). `ratchet` is the Sony Toy Ratchet Noisemaker (noisy, 3 kHz clicks). `laugh` has 101 hits, all real laughter, excluded.
- Tag manifest: only 68 tags exist, so `#toy #comedy #funny #boing #spring #slide #whistle #squeak #honk #horn #duck #clown #party #zip #zoom #bounce #wobble #pop` match 0 files. `#cartoon` has 629 files (Sony Vintage Cartoon plus tagged Warner Bros and Sound Ideas tracks).
- No file is named for a rubber chicken or a kazoo. The kazoo exists only as a vendor-list entry (Sound Ideas 1020 list 11-1 "KAZOO, downward slide, comedy", inside the file `Track 11`) and is in the pool (07). No rubber chicken appears in any of the three vendor lists.
- Found only by the vendor lists (file names are `adNN`, `NNN` or `Track NN`): Sound Ideas `List.pdf` and Warner Bros `List.pdf` (1,487 items). Disc 3 (not used, a gap) also lists rubber squeaks, a springy guitar-bend stretch, horn bonks and squawks; discs 4 and 5 were not reached by keyword (the grep output filled with disc 3 rows).

## Pool picks and what was left out

Pool: see README. Considered and not used: Warner Bros disc 2 `129` item 5 "bonk and zing" (rises to about 3.4 kHz, shrill); Flexitone warbles (Sound Ideas 1020 tracks 56 and 57, pitch about 4 kHz); Sound Ideas 1021 track 35 "whistle comedy sting" (about 6 kHz); Sound Ideas 1014 track 23 (tagged `#laugh`, holds a "laughing horn"); Sony Boing Box 03 (steady 3 kHz tone); Sony Boing Box Short Hit 05 (dropped as a near duplicate of Boing Box 10); jaw harp single boings (Sound Ideas 1020 track 24, same instrument as pool 02 and 12); Sound Ideas 1006 track 10 toy bird (tagged `#alarm`, chirps); Sony Wet Squoosh Pop 03 and 04 (hiss at -40 dB); Raspy String Can Pull; Sony cuckoos (silent gap inside the clip); Sound Ideas 1011 warbling tones (sci-fi, steady high pitch); wood xylophone glisses and piano glisses on Warner Bros disc 2 (tracks 53 to 61, not tried within the budget).
