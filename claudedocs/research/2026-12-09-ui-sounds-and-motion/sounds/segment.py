import sys,math,array,subprocess,json
R="/Volumes/Process/Sound Effects/"
d=json.load(open(R+'hashtag_tags_manifest.json')); P=[f['new_rel'] for f in d['files']]
def seg(stem,thr=-45,gap=0.12,minlen=0.15,maxn=14,maxs=40):
    p=[x for x in P if x.startswith(stem+'#')][0]
    b=subprocess.run(['ffmpeg','-v','error','-t',str(maxs),'-i',R+p,'-ac','1','-ar','16000','-f','s16le','-'],capture_output=True).stdout
    a=array.array('h');a.frombytes(b);sr=16000;w=160
    env=[];zc=[]
    for i in range(0,len(a)-w,w):
        s=a[i:i+w]; r=math.sqrt(sum(x*x for x in s)/w)/32768
        env.append(20*math.log10(r+1e-9)); zc.append(sum(1 for j in range(1,w) if (s[j-1]<0)!=(s[j]<0))*sr/(2*w))
    segs=[];st=None;last=None
    for i,e in enumerate(env):
        if e>thr:
            if st is None: st=i
            last=i
        elif st is not None and i-last>gap*100:
            segs.append((st,last));st=None
    if st is not None: segs.append((st,last))
    print('##',stem.split('/')[-2][:12],stem.split('/')[-1],'segments(start-end s, peak dB, zcr Hz at 25/50/75%):')
    n=0
    for s,e in segs:
        if (e-s)*0.01<minlen: continue
        pk=max(env[s:e+1]); L=e-s
        z=[round(sorted(zc[s+int(L*f)-2:s+int(L*f)+3] or [0])[2 if L>5 else 0]) for f in (.25,.5,.75)] if L>5 else []
        print('  %.2f-%.2f (%.2fs) pk%d z%s'%(s*.01,e*.01,(e-s)*.01,round(pk),z)); n+=1
        if n>=maxn: break
for st in sys.argv[1:]: seg(st)
