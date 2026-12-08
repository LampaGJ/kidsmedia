# Teen Titans (2003) episode labeling — feasibility spike, 2026-12-07

Source: `/Volumes/Media/Rips/Teen Titans/` — 80 MakeMKV files (`B1_tNN.mkv`, `C1_tNN.mkv`) in 7 folders
named "Season 1..7". The folders are **discs, not seasons** (the "Season 1" folder's `B1_t02` is late-series
content: "after months of fighting the Brotherhood of Evil"). Show has 65 episodes (TVmaze id 765, 5 seasons x 13).

## What the files contain
- video mpeg2 720x480; audio ac3 stereo eng; subtitle = `dvd_subtitle` (bitmap, OCR-only); **no closed captions**.
- Episode-length files ~22.9 min; extras 2-3 min (e.g. `B1_t00`); some files 25 min (`C1_t01`, larger size).

## Spike results (3 files, first 4 min of audio)
- `mlx_whisper` + `mlx-community/whisper-turbo` (already on /Volumes/Models): ~5 s per 4-min sample, clean text.
  Whole run for 80 files x full episode estimated well under an hour.
- `mlx_whisper` CLI wrote only the first of several input files in one call -> run one file per call.
- Embedding match (`nomic-embed-text`) of transcript vs TVmaze synopses: **weak** (top scores ~0.67, flat, wrong
  hits). TVmaze synopses are one sentence and 21 of 65 are empty. Not usable alone.
- `B1_t02` and `B1_t04` have identical transcripts (different audio bytes, different file sizes): **duplicate
  versions exist** and must be deduped before assignment.

## Plan (deterministic first, model output captured, never inside the transform)
1. Capture: whisper-turbo transcript of each full file -> `transcripts/<disc>_<track>.txt` (committed).
2. Reference: multi-sentence plot summaries per episode (Wikipedia list of episodes + wiki synopses) -> captured json.
3. Score: embeddings (nomic-embed-text, or local Qwen3-Embedding-4B) of transcript vs summary -> committed matrix.
4. Assign: one-to-one assignment (Hungarian) with constraints: dedupe by transcript similarity, within-disc track
   order is a prior, runtime filter drops extras; report margin per assignment.
5. Human-confirm table for assignments with a thin margin; commit the final map (`map.tsv`) with input hashes.
6. Feed the map into the ipadify link-tree build (`TV Shows/Teen Titans/Season N/Teen Titans - SxxEyy - Title.mkv`).

## Update — full run (73 transcripts, matching, OCR test)
- Box-set order captured: TVDB "DVD order" (65 episodes) -> `reference.json` (built by `build-reference.py`;
  TVDB overviews for all 65, Wikipedia summaries for 53).
- The 7 folders are discs but are NOT in season order; the correction to the spike: the earlier "t02 == t04"
  was a multi-file `mlx_whisper` output-overwrite artifact. All 66 episode-length files have distinct transcripts
  (0 duplicate clusters at cosine >= 0.97). 14 extras (2.2-min bumper on every disc, 3-15 min specials).
- 66 episode-length files vs 65 episodes: one file is surplus (a special, e.g. the 25.3-min `d1_B1_t01`, or an extra).
- Synopsis-vs-transcript embedding match (`match-titans.py`, `map.tsv`): one-to-one assignment covers all 65
  episodes but **52 of 66 rows are low-margin (REVIEW)** and the disc/track order is not monotonic. Not trusted.
- On-screen title OCR (`tesseract`): **does not work** — no title card in the opening; show goes cold open -> logo ->
  credits (~2:30, "directed by"). Contact sheet of d2_B1_t09 confirms.
- Next step with real signal: text-to-text match against per-episode fan transcripts (full-episode whisper vs
  transcript), plus director/writer credit OCR (~2:30) as a tie-breaker; human-confirm remaining rows.

## Update 2 — solved: full transcripts vs fan scripts (2026-12-07)
- Reference upgrade: Springfield!Springfield full fan scripts for all 65 episodes (`fetch-ss.py`, `ss-index.html`, `scripts-ss/`).
  subslikescript.com sits behind a captcha challenge (skipped). The site's SxxExx labels are NOT reliable (S1 content is in DVD order
  under aired titles; S1E11-13 files are UTF-16 debris, cleaned in `clean()`). Each script's identity = its TVDB DVD-order slot
  (`tt-identity.py`); the synopsis cross-check agrees on 57/65, the 8 disagreements are multi-part/near pairs (synopsis overlap is a
  tie) and were settled by content: s01e12 has "chronoton" 5x and opens with Robin's dream (Apprentice 1); s01e13 opens "Robin? Robin!"
  (search for the missing leader, Apprentice 2); s02e10 ends on BB/Terra aftermath (Betrayal); s02e13 ends "I'll never forget you, Terra"
  (Aftershock 2). Those 8 rows are tier B.
- Capture: full-episode whisper-turbo transcripts of all 66 episode-length files (`transcribe-full.sh`, `transcripts-full/`, 1933 s).
- Match: `tt-match.py` TF-IDF(1-2gram) + Hungarian with a 0.25 no-match floor. Every real episode scores 0.68-0.90 against its script and
  <=0.13 against any other (row margin >= 0.60). Independent checks: `check-second-method.py` (first-6-min unigram method 61/64 agree;
  the 3 misses are thin-opening files) and disc layout: each disc is one contiguous run of DVD slots (d1 58-65, d2 1-11, d3 12-19,
  d4 20-29, d5 30-38, d6 40-48, d7 49-57), ascending or descending.
- Correction to the "66 files vs 65 episodes, one surplus" premise: 64 files are episodes; 2 long files are not
  (`d1_C1_t01` 25.3 min = creator commentary over Homecoming, `d3_E3_t01` 21.9 min = comic-history featurette). Episode **Titans East (2)**
  (DVD slot 39, aired S3E13) has no file: disc 5 jumps from `B1_t07` to `B1_t09`/`B1_t10` and slot 39 is the only hole in 1..65.
