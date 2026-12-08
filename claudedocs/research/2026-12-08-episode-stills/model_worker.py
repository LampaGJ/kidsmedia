# @pocTriage  MODEL STEP (the only place a model runs). Reads jobs JSONL, loads Qwen4 VLM once, writes one capture JSON per job.
# Captures: {jobId, promptHash, modelPath, imageHashes, params, output, timings, peakGB}. Deterministic code consumes captures later.
# Run with the venv python:  /Volumes/Models/venvs/qwen4-mlxvlm/bin/python -I model_worker.py jobs.jsonl captures_dir
import hashlib, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from progress import Progress
MODEL = "/Volumes/Models/mlx-models/Qwen4-35B-A3B-MLX-4bit-Abliterated"
import mlx.core as mx
from mlx_vlm import load, generate
from mlx_vlm.prompt_utils import apply_chat_template

def json_lp(tok, schema):
    # mlx-vlm's structured.py only knows HF fast tokenizers; Qwen4Tokenizer is tiktoken. Same logic as the vendor's
    # shiftedx-bench-recommended/native-json.patch, applied at runtime so the venv stays untouched.
    import mlx_vlm.structured as st
    if id(tok) not in st._llg_tokenizer_cache and type(tok).__name__ == "Qwen4Tokenizer":
        from llguidance.tiktoken import lltokenizer_from_encoding
        enc = tok.model; stops = list(dict.fromkeys(t for t in (tok.eos_token_id, tok.pad_token_id) if t is not None))
        st._llg_tokenizer_cache[id(tok)] = lltokenizer_from_encoding(enc, n_vocab=enc.n_vocab, eos_token=stops or None)
    return st.build_json_schema_logits_processor(tok, schema)

def sha(b): return hashlib.sha256(b).hexdigest()[:16]

def main(jobs_path, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    jobs = [json.loads(l) for l in open(jobs_path) if l.strip()]
    todo = [j for j in jobs if not os.path.exists(os.path.join(out_dir, j["id"] + ".json"))]
    P = Progress("episode-stills-" + os.path.basename(out_dir.rstrip("/")), len(jobs)); P.tick(len(jobs) - len(todo), state="loading")
    t0 = time.time(); model, processor = load(MODEL, trust_remote_code=True); load_s = time.time() - t0
    print(f"loaded in {load_s:.1f}s, mem {mx.get_active_memory()/1e9:.1f} GB", flush=True)
    for n, j in enumerate(todo):
        msgs = ([{"role": "system", "content": j["system"]}] if j.get("system") else []) + [{"role": "user", "content": j["prompt"]}]
        kw = {}
        if j.get("reasoning_effort"): kw["reasoning_effort"] = j["reasoning_effort"]
        prompt = apply_chat_template(processor, model.config, msgs, num_images=len(j.get("images", [])), **kw)
        lp = None
        if j.get("schema"):
            lp = [json_lp(getattr(processor, "tokenizer", processor), j["schema"])]
        mx.reset_peak_memory(); t1 = time.time(); err = None; res = None
        try:
            gk = dict(max_tokens=j.get("max_tokens", 600), temperature=j.get("temperature", 0.0), verbose=False)
            if lp: gk["logits_processors"] = lp
            if j.get("images"): gk["image"] = j["images"]
            res = generate(model, processor, prompt, **gk)
        except Exception as e:
            err = repr(e)
        wall = time.time() - t1
        cap = {"jobId": j["id"], "model": MODEL, "promptHash": sha(((j.get("system") or "") + "\n" + j["prompt"]).encode()),
               "system": j.get("system"), "prompt": j["prompt"], "reasoning_effort": j.get("reasoning_effort"), "temperature": j.get("temperature", 0.0),
               "schema": bool(j.get("schema")), "max_tokens": j.get("max_tokens", 600), "meta": j.get("meta", {}),
               "images": j.get("images", []), "imageHashes": [sha(open(p, "rb").read()) for p in j.get("images", [])],
               "output": getattr(res, "text", None), "error": err, "wallS": round(wall, 2),
               "promptTokens": getattr(res, "prompt_tokens", None), "genTokens": getattr(res, "generation_tokens", None),
               "prefillTps": getattr(res, "prompt_tps", None), "decodeTps": getattr(res, "generation_tps", None),
               "peakGB": round(mx.get_peak_memory() / 1e9, 2), "loadS": round(load_s, 1)}
        json.dump(cap, open(os.path.join(out_dir, j["id"] + ".json"), "w"), indent=1)
        P.tick(len(jobs) - len(todo) + n + 1, job=j["id"], wallS=cap["wallS"], err=err)
        print(j["id"], cap["wallS"], "s", cap["promptTokens"], "ptok", cap["genTokens"], "gtok", cap["peakGB"], "GB", err or "", flush=True)
    P.finish()
if __name__ == "__main__": main(sys.argv[1], sys.argv[2])
