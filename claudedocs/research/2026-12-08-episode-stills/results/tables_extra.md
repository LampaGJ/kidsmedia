# Extra tables (09_batch34_stats.py)

## T6 thinking mode (reasoning_effort=low, no schema, max 1800 tokens) vs schema + thinking off, listwise 12 frames at 448

| episode | wall s | gen tokens | JSON parsed |
|---|---|---|---|
| s-batman-the-animated-series-s01e01 | 26.37 | 1547 | True |
| s-batman-the-animated-series-s01e03 | 28.17 | 1800 | False |
| s-batman-the-animated-series-s01e06 | 27.51 | 1800 | False |
| s-bluey-s01e04 | 16.45 | 1088 | True |
| s-bluey-s01e08 | 26.09 | 1800 | False |
| s-bluey-s01e10 | 26.42 | 1800 | False |

thinking: 2/6 parsed, mean wall 25.2 s (schema/off: 4.2 s)

## T7 two-stage probe: listwise with short reasons (<=8 words)

| variant | n | images | mean wall s | mean prompt tok | mean gen tok | parsed |
|---|---|---|---|---|---|---|
| short12 | 20 | 12 | 3.08 | 1807 | 75 | 20/20 |
| prune6 | 20 | 6 | 2.00 | 999 | 72 | 20/20 |

## T8 agreement of the chosen frame (same frame id)

- short12 top-1 equals long-reason list448 top-1: 19/20
- prune6 top-1 equals short12 top-1: 7/20
- prune6 top-1 is inside the short12 top-3: 17/20
- short12 top-1 survived the prune to 6 frames (was kept): 11/20