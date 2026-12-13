#!/usr/bin/env python3
"""What a play costs besides the Companion steps, on the Pi, with no Apple TV and no network (issue #111).

    sudo -n -u kidsmediastate nice -n 19 /opt/kidsmedia-atv/venv/bin/python -I measure_overheads.py <dir with atv_bridge.py and companion_min.py>

@pocTriage: research harness. It starts fresh interpreters and times: the bare start, the compile of the two source files (the main script
is compiled on every run: only imported modules get a .pyc), `import asyncio`, a run of the bridge that ends at once on a bad request
(start, compile, the bridge's own imports and argparse), and the import of companion_min with its crypto, with and without a .pyc.
Prints one JSON line of seconds and kilobytes, three runs of each.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time

folder = sys.argv[1]
py = sys.executable


def timed(argv, n=3, **kw):
    out = []
    for _ in range(n):
        start = time.monotonic()
        subprocess.run(argv, capture_output=True, timeout=120, **kw)
        out.append(round(time.monotonic() - start, 3))
    return out


def inproc(code, n=3):
    out = []
    for _ in range(n):
        r = subprocess.run([py, "-I", "-c", code], capture_output=True, text=True, timeout=120)
        out.append(json.loads(r.stdout.strip().splitlines()[-1]))
    return out


res = {}
res["python_start_s"] = timed([py, "-I", "-c", "pass"])
res["compile_s"] = inproc("import time,json;r={}\nfor f in ('atv_bridge.py','companion_min.py'):\n"
                          " s=open(%r+'/'+f).read();t=time.monotonic();compile(s,f,'exec');r[f]=round(time.monotonic()-t,3)\nprint(json.dumps(r))" % folder)
res["import_asyncio_s"] = inproc("import time,json;t=time.monotonic();import asyncio;print(json.dumps(round(time.monotonic()-t,3)))")
res["bridge_bad_request_s"] = timed([py, "-I", folder + "/atv_bridge.py", "play", "--id", "x", "--url", "y"])
with tempfile.TemporaryDirectory() as tmp:
    shutil.copy(folder + "/companion_min.py", tmp)
    code = ("import sys,time,json,resource;sys.path.insert(0,%r);t=time.monotonic();import companion_min as c;c.load_crypto();"
            "print(json.dumps({'s':round(time.monotonic()-t,3),'rss_kb':resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}))" % tmp)
    res["module_import_no_pyc"] = []
    for _ in range(3):
        shutil.rmtree(tmp + "/__pycache__", ignore_errors=True)
        res["module_import_no_pyc"].append(inproc(code, 1)[0])
    res["module_import_with_pyc"] = inproc(code, 3)
res["rss_bare_python_kb"] = inproc("import json,resource;print(json.dumps(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss))", 1)[0]
print(json.dumps(res, separators=(",", ":")))
