import subprocess,array,math,json,sys
D="/Volumes/Local Files/Projects/kidsmedia/web/audio/sfx/shake/"
files=json.load(open(D+"pool.json"))["files"]
def feat(f,N=24):
    b=subprocess.run(['ffmpeg','-v','error','-i',D+f,'-ac','1','-ar','16000','-f','s16le','-'],capture_output=True).stdout
    a=array.array('h');a.frombytes(b);sr=16000;w=800
    env=[];z=[]
    for i in range(0,len(a)-w+1,w):
        s=a[i:i+w];r=math.sqrt(sum(x*x for x in s)/w)/32768
        env.append(max(-70,20*math.log10(r+1e-9)));z.append(sum(1 for j in range(1,w) if (s[j-1]<0)!=(s[j]<0))*sr/(2*w))
    pk=max(env);env=[e-pk for e in env]
    def rs(x):
        return [x[min(len(x)-1,int(i*len(x)/N))] for i in range(N)]
    return len(a)/sr,rs(env),[math.log(max(v,100)) for v in rs(z)]
def corr(a,b):
    ma=sum(a)/len(a);mb=sum(b)/len(b)
    na=math.sqrt(sum((x-ma)**2 for x in a));nb=math.sqrt(sum((x-mb)**2 for x in b))
    return 0 if na*nb==0 else sum((x-ma)*(y-mb) for x,y in zip(a,b))/(na*nb)
F={f:feat(f) for f in files}
rows=[]
for i,f in enumerate(files):
    for g in files[i+1:]:
        d1,e1,z1=F[f];d2,e2,z2=F[g]
        rows.append((round(corr(e1,e2),2),round(corr(z1,z2),2),round(min(d1,d2)/max(d1,d2),2),f,g))
print('pairs with envelope corr>0.8 AND pitch-contour corr>0.6 AND length ratio>0.7 (near duplicates):')
for r in sorted(rows,reverse=True):
    if r[0]>0.8 and r[1]>0.6 and r[2]>0.7: print(r)
print('top 8 by envelope corr:')
for r in sorted(rows,reverse=True)[:8]: print(r)
print('top 8 by pitch corr:')
for r in sorted(rows,key=lambda r:-r[1])[:8]: print(r)
