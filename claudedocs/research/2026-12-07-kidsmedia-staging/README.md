# KidsMedia library staging pipeline (2026-12-07)

Scripts and captures that built the staged library in `/Volumes/Media/KidsMedia/Videos` and synced it to the
T7 drive. Tracking issues: [#1](https://github.com/LampaGJ/kidsmedia/issues/1) (Teen Titans),
[#2](https://github.com/LampaGJ/kidsmedia/issues/2) (embedded posters), [#3](https://github.com/LampaGJ/kidsmedia/issues/3) (web UI).
The scripts ran from `/tmp/kidsmedia-ipadify/` and keep their absolute paths. They are the record of what ran,
not a portable tool.

## Order of operations

1. `drm-probe.sh` classifies every file in `/Volumes/Media/Movies` and `TV Shows` by FairPlay tag (`drms`/`drmi`).
   Results: `free-titles.txt` (DRM-free) and `drm-titles.txt` (protected; Infuse cannot play these).
2. `build-links.sh` builds a symlink tree with clean names for the Process-volume picks. `ipadify --queue` converts it.
   `rips-encode.sh` re-encodes the `/Volumes/Media/Rips` discs. `picks.txt` lists the DRM-free `Media/Movies` picks,
   copied as they are. `chain-pete.sh` copies *The Adventures of Pete & Pete*.
3. `downscale-hq.sh` re-encodes the four 2160p films to 1080p-wide SDR H.264 at about 6 Mbps (HDR is tone-mapped).
   `rebitrate-shrek.sh` does the same for the four 10 to 11 Mbps Shrek films, which are already 1080p.
4. `fetch-art.py` captures one poster per title from TVDB (OMDb fallback) into `/Volumes/Media/KidsMedia/artwork/`.
   `poster-overrides.py` pins the five titles it could not match: Minions and Monsters, Road Runner, the Dragons short and Clone Wars Volumes 1 and 2 (`poster-probe.py` found the TVDB ids).
   `artwork-manifest.json` records source, id, URL, sha256 and size for every poster.
5. `embed-art.sh` embeds each poster and a clean title into its mp4 by stream copy (idempotent).
6. `finish-up.sh` waits for the other jobs, then runs steps 4 and 5 once more.
7. Added 2026-12-08: the Simpsons (seasons 3 to 13), Star Trek (Animated Series, Prodigy, The Next Generation) and four family classics.
   - `simpsons-encode.py` encodes 255 episodes to 720p H.264 at 1.8 Mbps, keeps the English audio, and labels by aired order with
     English titles from `simpsons-tvmaze-83-episodes.json`. `simpsons-verify.py` checked every file's English subtitles against
     TVmaze: 239 of 255 agreed with the file numbers, season 3 is shifted by one (the release omits the aired premiere), and season 9
     is shifted for 15 files. `simpsons-verify.tsv` holds the result, and the encoder applies it. `simpsons-map.tsv` is the final map.
   - `build-links3.sh` builds the link trees for ipadify (Singin' in the Rain, It's a Wonderful Life black-and-white cut, Star Trek TAS
     and Prodigy to staging; TNG to the overflow volume).
   - `foreign-classics.sh` handles the two subtitled films: Like Stars on Earth (soft English track) and Children of Heaven
     (English subtitles burned in). ipadify drops subtitles, so these two skip it.
   - TNG (82 GB) is staged on `/Volumes/Process/KidsMedia-overflow/Videos` because the main staging volume had too little free space.
     `fetch-art.py` and `embed-art.sh` (`VID=` override) accept that root, and `finish-up2.sh` syncs both roots to the T7.
   - `finish-up2.sh` runs the final pass: posters, embeds, the two T7 syncs, then the web data build.
8. `library-listing.py` writes `claudedocs/library-listing.md`: the planned library, per-show summaries, no sizes.

## Notes

- Posters come from the network and the manifest pins what was fetched. Re-running step 4 later can change a poster.
- `Wile E. Coyote and Road Runner` uses the umbrella *Looney Tunes* poster, because TVDB has no series for the shorts.
- The sync to the T7 is `rsync -rt --no-perms --no-owner --no-group` with `.DS_Store`, `._*`, `*.jsonl`, `*.part.mp4`
  and `*.tmp.mp4` excluded. exFAT stores no permissions, and macOS writes `._*` stubs on it.
- The T7 ends at 1,389 files (1,213 staged plus 176 TNG on the overflow volume), every one with an embedded poster.
- exFAT leaves macOS `._*` stub files; `find /Volumes/KidsMedia -name '._*' -delete` clears them. One for a Bluey episode regenerates each time.
- Poster fix, 2026-12-08: name search had matched 'Bluey' to a 1976 police drama and 'The Lion King' to the 2019 remake (the file is the 1994 film). Both are now pinned in `poster-overrides.py` (Bluey 353546, The Lion King 377) and `replace-art.sh` swaps the embedded art by stream copy. Staging is fixed and verified by hash (149 Bluey files and the Lion King); the T7 copy still carries the old art until the drive is back on the Mac and `ROOT=/Volumes/KidsMedia ./replace-art.sh "TV Shows/Bluey" "Movies/The Lion King"` runs.
- Teen Titans labelling has its own folder: `../2026-12-07-teen-titans-labeling/`.
