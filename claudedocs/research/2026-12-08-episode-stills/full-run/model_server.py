# @pocTriage: MODEL CAPTURE STEP, the only place a model runs in the full run (issue #25). Loads Qwen4-35B-A3B once, then polls queue/ for job files
# queue/<NNN>__<unit>__<kind>.jsonl and writes one capture JSON per job to captures/<job file stem>/<jobId>.json (resumable: a job with a capture is skipped).
# Exits when queue/STOP exists and nothing is pending. Refuses to load when free memory is under 40 GB.
# Run:  nice -n 15 /Volumes/Models/venvs/qwen4-mlxvlm/bin/python -I model_server.py
import glob, hashlib, json, os, re, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
MODEL = "/Volumes/Models/mlx-models/Qwen4-35B-A3B-MLX-4bit-Abliterated"
QUEUE, CAPS = FR + "/queue", FR + "/captures"
MIN_FREE_GB = 40

def free_gb():
    out = subprocess.run(["memory_pressure"], capture_output=True, text=True).stdout
    pct = int(re.search(r"free percentage:\s*(\d+)%", out).group(1))
    mem = int(subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True).stdout)
    return pct / 100 * mem / 1e9

def sha16(b): return hashlib.sha256(b).hexdigest()[:16]

def main():
    g = free_gb()
    print(f"free memory {g:.1f} GB", flush=True)
    if g < MIN_FREE_GB:
        print(f"REFUSED: free memory {g:.1f} GB is under {MIN_FREE_GB} GB", flush=True); sys.exit(3)
    import mlx.core as mx
    from mlx_vlm import load, generate
    from mlx_vlm.prompt_utils import apply_chat_template

    def json_lp(tok, schema):       # runtime form of the vendor's native-json.patch (tiktoken tokenizer); the venv stays untouched
        import mlx_vlm.structured as st
        if id(tok) not in st._llg_tokenizer_cache and type(tok).__name__ == "Qwen4Tokenizer":
            from llguidance.tiktoken import lltokenizer_from_encoding
            enc = tok.model; stops = list(dict.fromkeys(t for t in (tok.eos_token_id, tok.pad_token_id) if t is not None))
            st._llg_tokenizer_cache[id(tok)] = lltokenizer_from_encoding(enc, n_vocab=enc.n_vocab, eos_token=stops or None)
        return st.build_json_schema_logits_processor(tok, schema)

    os.makedirs(QUEUE, exist_ok=True); os.makedirs(CAPS, exist_ok=True)
    P = Progress("episode-stills-full-model", None)
    t0 = time.time(); model, processor = load(MODEL, trust_remote_code=True); load_s = time.time() - t0
    print(f"loaded in {load_s:.1f}s, mem {mx.get_active_memory()/1e9:.1f} GB", flush=True)
    done = 0; peak = 0.0; idle_since = time.time(); hard_stop = False
    while True:
        files = sorted(glob.glob(QUEUE + "/*.jsonl")); worked = False
        for qf in files:
            stem = os.path.basename(qf)[:-6]; od = os.path.join(CAPS, stem); os.makedirs(od, exist_ok=True)
            for line in open(qf):
                if not line.strip(): continue
                j = json.loads(line); cp = os.path.join(od, j["id"] + ".json")
                if os.path.exists(QUEUE + "/STOP"): hard_stop = True; break      # STOP is honoured between jobs (safety stop)
                if is_complete(cp): continue
                msgs = ([{"role": "system", "content": j["system"]}] if j.get("system") else []) + [{"role": "user", "content": j["prompt"]}]
                kw = {"reasoning_effort": j["reasoning_effort"]} if j.get("reasoning_effort") else {}
                prompt = apply_chat_template(processor, model.config, msgs, num_images=len(j.get("images", [])), **kw)
                lp = [json_lp(getattr(processor, "tokenizer", processor), j["schema"])] if j.get("schema") else None
                mx.reset_peak_memory(); t1 = time.time(); err = None; res = None
                try:
                    gk = dict(max_tokens=j.get("max_tokens", 600), temperature=j.get("temperature", 0.0), verbose=False)
                    if lp: gk["logits_processors"] = lp
                    if j.get("images"): gk["image"] = j["images"]
                    res = generate(model, processor, prompt, **gk)
                except Exception as e:
                    err = repr(e)
                wall = time.time() - t1; pk = mx.get_peak_memory() / 1e9; peak = max(peak, pk)
                cap = {"jobId": j["id"], "model": MODEL, "promptHash": sha16(((j.get("system") or "") + "\n" + j["prompt"]).encode()),
                       "system": j.get("system"), "prompt": j["prompt"], "reasoning_effort": j.get("reasoning_effort"), "temperature": j.get("temperature", 0.0),
                       "schema": bool(j.get("schema")), "max_tokens": j.get("max_tokens", 600), "meta": j.get("meta", {}),
                       "images": [os.path.basename(p) for p in j.get("images", [])], "imageHashes": [sha16(open(p, "rb").read()) for p in j.get("images", [])],
                       "output": getattr(res, "text", None), "error": err, "wallS": round(wall, 2),
                       "promptTokens": getattr(res, "prompt_tokens", None), "genTokens": getattr(res, "generation_tokens", None),
                       "prefillTps": getattr(res, "prompt_tps", None), "decodeTps": getattr(res, "generation_tps", None), "peakGB": round(pk, 2), "loadS": round(load_s, 1)}
                cap["end"] = {"complete": True, "stage": 2, "count": 1}
                tmp = cp + ".tmp"; json.dump(cap, open(tmp, "w"), separators=(",", ":")); os.replace(tmp, cp)
                done += 1; worked = True; idle_since = time.time()
                P.tick(done, jobId=j["id"], wallS=cap["wallS"], err=err, peakGB=round(peak, 2), queueFile=stem)
                print(j["id"], cap["wallS"], "s", cap["promptTokens"], "ptok", cap["genTokens"], "gtok", cap["peakGB"], "GB", err or "", flush=True)
            if hard_stop: break
            if worked: break                      # re-scan the queue so earlier (cheaper) units are served first
        if hard_stop: break
        if not worked:
            if os.path.exists(QUEUE + "/STOP"):
                break
            P.tick(done, state="idle", peakGB=round(peak, 2)); time.sleep(3)
    P.finish(peakGB=round(peak, 2)); print("model server done", done, "jobs, peak GB", round(peak, 2), flush=True)

if __name__ == "__main__":
    main()
