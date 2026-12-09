# @pocTriage: prints the #32 animation start/cancel report from a simulator run; reads a JSON file only.
import json,sys
d=json.loads(json.loads(open(sys.argv[1]).read().strip()))
tot=0
for k,v in d.items():
    if k=='errs': print('errs',v); continue
    if 'error' in v: print(k,'ERROR',v['error']); continue
    print(f"{k}: starts {v['total']} dup-groups {v['dupGroups']} cancels {v['cancels']}")
    for b in v['bad']: print('     BAD',b)
    if len(sys.argv)>2:
        for r in v['rows']: print('        ',r)
