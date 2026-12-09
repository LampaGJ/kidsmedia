# @pocTriage spike: summarises the recorded animationstart/transitionrun events of a pull-release-reload cycle; reads one JSON, writes nothing
import json,sys,collections
d=json.loads(json.loads(open(sys.argv[1]).read())['read'])
t={}
for e in d:
    if e[0]=='mark': t.setdefault(e[1],e[3])
ps,rl,ld=t['pullstart'],t['release'],t['load']
ph={'during pull':[],'release to reload':[],'after reload (first 3 s)':[]}
for e in d:
    if e[0]=='mark': continue
    ts=e[3]
    if ts<rl: ph['during pull'].append(e)
    elif ts<ld: ph['release to reload'].append(e)
    elif ts<=ld+3000: ph['after reload (first 3 s)'].append(e)
for k,v in ph.items():
    c=collections.Counter((x[0],x[1],x[2].split('.')[0] if x[2].startswith('#') else x[2]) for x in v)
    print(f'{k}: {len(v)} events (animationstart {sum(1 for x in v if x[0]=="animationstart")}, transitionrun {sum(1 for x in v if x[0]=="transitionrun")}); elements {len(set(x[2] for x in v))}')
    for (a,b,c2),n in sorted(c.items(), key=lambda z:-z[1])[:14]: print('   ',n,'x',a,b,c2)
print('reload gap ms',ld-rl)
