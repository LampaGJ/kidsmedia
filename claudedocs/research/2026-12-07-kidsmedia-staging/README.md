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
   `poster-overrides.py` pins the two titles it could not match (`poster-probe.py` found the TVDB ids).
   `artwork-manifest.json` records source, id, URL, sha256 and size for every poster.
5. `embed-art.sh` embeds each poster and a clean title into its mp4 by stream copy (idempotent).
6. `finish-up.sh` waits for the other jobs, then runs steps 4 and 5 once more.
7. `library-listing.py` writes `claudedocs/library-listing.md`: the planned library, per-show summaries, no sizes.

## Notes

- Posters come from the network and the manifest pins what was fetched. Re-running step 4 later can change a poster.
- `Wile E. Coyote and Road Runner` uses the umbrella *Looney Tunes* poster, because TVDB has no series for the shorts.
- The sync to the T7 is `rsync -rt --no-perms --no-owner --no-group` with `.DS_Store`, `._*`, `*.jsonl`, `*.part.mp4`
  and `*.tmp.mp4` excluded. exFAT stores no permissions, and macOS writes `._*` stubs on it.
- Teen Titans labelling has its own folder: `../2026-12-07-teen-titans-labeling/`.
