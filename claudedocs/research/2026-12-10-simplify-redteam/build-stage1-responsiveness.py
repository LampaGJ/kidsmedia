#!/usr/bin/env python3
"""@pocTriage: (simplify-redteam, stage 1, responsiveness) reads the results-*.json files of responsiveness.mjs and prints the consolidated measurement table that goes into stage1-responsiveness.json.
Usage: python3 -I build-stage1-responsiveness.py <evidence dir>   (prints JSON lines: control, viewport, variant, metric, median_ms, worst_ms, runs)"""
import glob
import json
import sys

d = sys.argv[1]
rows = []
for f in sorted(glob.glob(d + '/results-*.json')):
    r = json.load(open(f))
    if r.get('exp') not in (None, 'controls') or 'measurements' not in r:
        continue
    for m in r['measurements']:
        if m.get('median_ms') is None and not m['metric'].startswith('swallowed'):
            continue
        row = {'control': m['control'], 'viewport': r['viewport'], 'variant': r['variant'], 'metric': m['metric'], 'median_ms': m['median_ms'], 'worst_ms': m['worst_ms'], 'runs': m['runs']}
        if m['metric'].startswith('swallowed'):
            row['swallowed'] = m.get('swallowed'); row['errors'] = m.get('errors')
        rows.append(row)
for row in rows:
    print(json.dumps(row))
