# Episode stills pilot: Qwen4-35B-A3B VLM picks one frame per TV episode (issue #7)

Pilot only: Batman: The Animated Series S1 (10 episodes: E01-E09 and E11, because the E10 file is a 3.6 s stub) and Bluey S1 (E02-E11). The full library has not been run.
Model reused, nothing downloaded: `/Volumes/Models/mlx-models/Qwen4-35B-A3B-MLX-4bit-Abliterated` (config.json and SHA256SUMS in that folder are the manifest), venv `/Volumes/Models/venvs/qwen4-mlxvlm` (mlx 0.32.5, mlx-vlm 0.8.2 fork bb224121, read-only).
Frames, resized variants and job files live in `/tmp/kidsmedia-stills/` (not committed). Captures (prompt hash, image hashes, output, timings) are in `captures/batch1..4`.

## Working recipe (load and call)

```sh
# deterministic prep (CPU, no model)
PY=/Volumes/Models/venvs/qwen4-mlxvlm/bin/python
$PY -I 01_pilot_manifest.py && $PY -I 02_extract_candidates.py && $PY -I 03_make_jobs.py batch1
# the ONLY model step: loads once (about 11 s warm), one capture JSON per job, resumable
$PY -I model_worker.py /tmp/kidsmedia-stills/jobs_batch1.jsonl captures/batch1
# deterministic consumers of the captures
$PY -I 05_analyze.py captures/batch1 captures/batch2
```

Python API used inside `model_worker.py`: `load(MODEL, trust_remote_code=True)`, `apply_chat_template(processor, model.config, [system,user], num_images=N, reasoning_effort="off")`, `generate(model, processor, prompt, image=[paths], max_tokens=..., temperature=0.0, logits_processors=[...])`. `--trust-remote-code` is required. CLI equivalent: `python -m mlx_vlm.generate --model <dir> --trust-remote-code --image a.jpg b.jpg --system ".." --prompt ".." --max-tokens 300 --temperature 0`.

Chat format (rendered with the model's own tiktoken encoder, no Jinja template): `<|im_start|>system\nReasoning effort is set to off.<|im_end|>\n<|im_start|>system\n{SYS}<|im_end|>\n<|im_start|>user\n<|vision_start|><|image_pad|><|vision_end|>(one per image, ALL before the text){prompt}<|im_end|>\n<|im_start|>assistant\n<think></think>`. Images are therefore positional: say "image 1 ... image N" in the text. `reasoning_effort` accepts off, low, high (default high = thinking on); off pre-fills an empty think block.

Structured output: stock `mlx_vlm.structured.build_json_schema_logits_processor` raises `ValueError: Only fast tokenizers are supported` for this model (Qwen4Tokenizer is tiktoken). `model_worker.json_lp` applies the vendor's `shiftedx-bench-recommended/native-json.patch` logic at runtime (`llguidance.tiktoken.lltokenizer_from_encoding`) so the venv stays untouched. Result: 0 parse failures in 350+ schema-constrained calls.

## Measured tables (full set in results/tables.md and results/tables_extra.md)

| stage (448 px wide unless noted) | calls | JSON ok | wall s | prompt tok | gen tok | peak GB |
|---|---|---|---|---|---|---|
| per-frame score, schema, 1 image, 448 / 672 / 896 | 240 / 24 / 24 | all | 1.34 / 1.48 / 1.64 | 358 / 520 / 637 | 73 | 33.5-33.8 |
| per-frame, no schema (prompt-only JSON) | 12 | 12/12 | 1.87 | 410 | 113 | 33.6 |
| listwise 12 images, 448 / 672 / 896 | 20 / 20 / 4 | all | 4.16 / 6.12 / 7.83 | 1799 / 3726 / 5210 | 144 | 34.9-35.0 |
| listwise 12 images, short reasons, 448 | 20 | 20/20 | 3.08 | 1807 | 75 | 34.9 |
| listwise after deterministic prune to 6 images | 20 | 20/20 | 2.00 | 999 | 72 | 34.3 |
| set-level, 30 images (10 eps x top 3), 448 / 672 | 2 / 2 | all | 11.0 / 14.7 | 4381 / 9200 | 325 | 34.9 / 35.3 |
| set-level, 1 labelled contact-sheet image | 2 | all | 7.5 | 2390 | 310 | 34.9 |
| thinking mode (effort low, no schema, 1800-token cap) | 6 | 2/6 | 25.2 | 1900 | 1,090-1,800 | 34.3 |

- Visual tokens: about one per 32x32 px block, 448 px wide = 110-145 tokens per frame. Decode 70-78 tok/s, prefill 370-920 tok/s. Warm load 11 s, 32.1 GB resident after load.
- Temperature 0 repeats are byte-identical (6/6). Listwise top-1 with long vs short reasons: same frame 19/20.
- Per-frame composite agreement across sizes is weak (Spearman 0.03-0.55 vs 896, top-1 same in 2/4), so integer per-frame scores are noisy at every size; no evidence that 672 or 896 improves picks. Listwise 448 vs 672 top-1 agree 14/20.
- Many images are fine: 30 images in one prompt (4.4k tokens at 448, 9.2k at 672) returned valid, sensible picks. 672 did not beat 448 on the set-level call. Above 30 images is untested.
- Deterministic prune 12 -> 6 (farthest-point colour, sharpest seed) saves 1.1 s but drops the model's own top-1 in 9/20 episodes. Not worth it.
- Thinking mode: 4 of 6 hit the token cap with no answer, 6x slower. Keep `reasoning_effort="off"` plus a JSON schema.

## Set-level quality (pilot, 10 episodes per show; contact sheets in results/)

Metrics are mean pairwise similarity of the chosen frames (lower = more distinguishable): colour histogram / description-word overlap.

| method | Batman hist | Bluey hist | notes after looking at the sheets |
|---|---|---|---|
| baseline 35% of runtime | 0.205 | 0.364 | dark or tiny subject (E01 red table, E03, E04), Bluey repeats house interiors (E03/E04/E06/E10) |
| per-frame score argmax (pf-top) | 0.185 | 0.218 | ties break to first frame; picks cluster |
| listwise top-1 (448) | 0.139 | 0.309 | best single-episode relevance (Man-Bat, "BEWARE THE SEWER KING" sign), Joker repeats, Bluey house repeats |
| code set-greedy on per-frame fit and similarity | 0.147 | 0.175 | most distinct on Bluey (bats at dusk for Fruitbat, door number 5 for Hotel); one weak Batman pick (E08) |
| model set-level (448, top-3 pool) | 0.178 | 0.250 | strongest title cues on Batman (Gotham Amusement sign, Ivy's rose, coin box); no cards or blanks |
| final = model set-level + code guard (swap if notCard<5) | 0.171 | 0.279 | no cards, blanks or near-black in either sheet; two swaps only |

Findings: the model earns its cost over the 35% baseline on both shows. It cannot be called a clear win over code-only set assignment on Bluey diversity; the two are close, and I did not run a blind human rating. Residual failures in `final`: three Batman picks are people close-ups with weak title cues (E06, E07, E08), E04 is a generic Joker-and-henchmen shot, Bluey E06/E11 are near-identical Bluey+Bingo close-ups.

## Recommended pipeline

1. Code: ffprobe, trim 8% each end, ffmpeg scene cuts plus 24 even samples, rejects (near-black, near-white, flat, one dominant colour, blur), colour-histogram near-duplicate drop, farthest-point pick of 12. 448 px JPEGs.
2. Model: listwise over 12 frames at 448, schema-constrained, short reasons, returns top 3 and an `avoid` list (3.1 s per episode).
3. Model: set-level per show-season, 10 episodes per call, 3 candidates each at 448 (1.1 s per episode).
4. Code: guard. Veto cards and blanks from `avoid` and the cheap checks, swap in the next candidate when two chosen frames are near-identical (colour-histogram intersection above a tuned threshold), assign with a greedy or Hungarian pass. All of this reads captures, never calls the model.
Per-frame scoring (16 s per episode) is optional, only needed for description-based similarity.

## Throughput and projection (1,273 episodes, 13 shows)

- GPU, recommended recipe: 3.1 + 1.1 = 4.2 s per episode, about 89 minutes for the library.
- Adding per-frame scoring: +16 s per episode, about 5.7 hours.
- CPU extraction: 123 s wall for 20 episodes with 4 workers, 6.2 s per episode, about 2.2 hours, CPU bound (scene-cut pass decodes every frame). It can overlap the GPU. ⚠ Even-sampling-only extraction would be cheaper but is untested.
- ⚠ Pilot shows are 7-22 minute episodes; the other 11 shows (longer, live action, Star Trek) are unmeasured.

## What failed or is open

- First model run crashed on the schema step (tokenizer type); fixed with the runtime patch above (1 repair).
- `bin/capacity` reported 26.9-27.6 GB available (below the 30 GB weights); I loaded anyway because `memory_pressure` showed 85% free and no other heavy process held memory. Peak was 35.3 GB with no swap seen.
- The card filter missed a Bluey title card at 44 s (sky blue with one prop, dominant colour below 0.72). No card reached any final pick, but the filter alone is not enough; keep the model `avoid` veto.
- Near-black reject removes 23-37 of 57-162 sampled frames per Batman episode; dark but valid night scenes may be lost. Threshold not tuned.
- Batman S1E10 file is 3.6 s long (broken file in the library); Bluey episodes all report 438.0 s.
- No ground truth: composite scores come from the same model; the judgement is by eye on 2 shows.
