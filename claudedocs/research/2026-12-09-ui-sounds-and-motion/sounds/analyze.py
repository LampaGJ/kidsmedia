import json,re,subprocess,sys,array,math
R="/Volumes/Process/Sound Effects/"
d=json.load(open(R+'hashtag_tags_manifest.json'))
idx={}
for f in d['files']: idx[f['new_rel']]=f
def find(sub):
    return [k for k in idx if sub in k]
def load(p):
    b=subprocess.run(['ffmpeg','-v','error','-i',p,'-ac','1','-ar','16000','-f','s16le','-'],capture_output=True).stdout
    a=array.array('h'); a.frombytes(b); return a
def an(p,maxs=3.0):
    a=load(p); sr=16000; w=160  # 10ms
    env=[]
    for i in range(0,min(len(a),int(maxs*sr))-w,w):
        s=a[i:i+w]; r=math.sqrt(sum(x*x for x in s)/w)/32768
        zc=sum(1 for j in range(1,w) if (s[j-1]<0)!=(s[j]<0))
        env.append((20*math.log10(r+1e-9), zc*sr/(2*w)))
    pk=max(e[0] for e in env)
    on=next((i for i,e in enumerate(env) if e[0]>pk-30),0)
    # decay: last frame above pk-30 dB
    last=max(i for i,e in enumerate(env) if e[0]>pk-30)
    dur=len(a)/sr
    pitch=[round(env[i][1]) for i in range(on,min(last,on+60),max(1,(last-on)//8 or 1)) if env[i][0]>pk-25]
    return dict(dur=round(dur,2),onset=on*0.01,live=round((last-on)*0.01,2),pk=round(pk,1),pitch=pitch[:9])
if __name__=='__main__':
    for sub in sys.argv[1:]:
        for k in sorted(find(sub)):
            print(k.replace('Sony/Vintage Cartoon/','SVC/').split('#')[0], an(R+k))
