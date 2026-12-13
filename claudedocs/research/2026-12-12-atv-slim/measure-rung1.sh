#!/bin/bash
# Rung 1 of #106: where do the 14 s of "import pyatv" go on the Pi Zero W, and are the .pyc files used?
# Runs ON THE BOX as the user kidsmedia, in /srv/state/atv-slim-spike only. Uses the live venv read-only,
# as the service user. Stage lines go to progress.jsonl. Peak memory comes from peak.py (no /usr/bin/time on the box).
#   ssh kidsmedia@192.168.68.54 'bash -s' < measure-rung1.sh
set -u
D=/srv/state/atv-slim-spike
cd "$D" || exit 1
P="$D/progress.jsonl"
PY=/opt/kidsmedia-atv/venv/bin/python
SP=/opt/kidsmedia-atv/venv/lib/python3.13/site-packages
AS="sudo -n -u kidsmediastate"
stage() { printf '{"job":"atv-slim-rung1","stage":"%s","at":"%s"}\n' "$1" "$(date -u +%FT%TZ)" >> "$P"; }

cat > "$D/peak.py" <<'PY'
import resource, subprocess, sys, time
t = time.monotonic()
rc = subprocess.call(sys.argv[1:])
r = resource.getrusage(resource.RUSAGE_CHILDREN)
print("PEAK rc=%d wall=%.1fs maxrss=%.1fMB" % (rc, time.monotonic() - t, r.ru_maxrss / 1024.0))
sys.exit(rc)
PY

stage start
# 1. compiled files: every .py in the venv has a matching .pyc for this Python?
py=$(find "$SP" -name '*.py' | wc -l)
pyc=$(find "$SP" -name '*.cpython-313.pyc' | wc -l)
nopyc=$(find "$SP" -name '*.py' | while read -r f; do d=$(dirname "$f"); b=$(basename "$f" .py); [ -e "$d/__pycache__/$b.cpython-313.pyc" ] || echo "$f"; done | wc -l)
echo "py_files=$py pyc_files=$pyc py_without_pyc=$nopyc" > "$D/pyc-coverage.txt"
ls -ld "$SP/pyatv/__pycache__" >> "$D/pyc-coverage.txt"
stage pyc-coverage-done

# 2. does the import read the .pyc files (and write none)? -v prints "code object from" per module and "wrote" per write.
$AS "$PY" -v -c 'import pyatv' > "$D/v.log" 2>&1
echo "code_object_from=$(grep -c 'code object from' "$D/v.log") wrote=$(grep -c '^# wrote' "$D/v.log") bad_magic_or_stale=$(grep -ci 'bad magic\|stale\|bytecode is stale' "$D/v.log")" > "$D/pyc-used.txt"
stage pyc-used-done

# 3. cold import (page cache dropped), then two warm imports, with and without -X importtime
sudo -n sh -c 'sync; echo 3 > /proc/sys/vm/drop_caches'
stage cold-start
$AS "$PY" "$D/peak.py" "$PY" -X importtime -c 'import pyatv' > "$D/peak-cold-importtime.txt" 2> "$D/importtime-cold.txt"
stage cold-done
$AS "$PY" "$D/peak.py" "$PY" -X importtime -c 'import pyatv' > "$D/peak-warm-importtime.txt" 2> "$D/importtime-warm.txt"
stage warm-importtime-done
for i in 1 2; do
  $AS "$PY" "$D/peak.py" "$PY" -c 'import pyatv' >> "$D/peak-warm-plain.txt" 2>&1
done
stage warm-plain-done
# 4. the Python start-up alone (no import), for the floor
$AS "$PY" "$D/peak.py" "$PY" -c 'pass' > "$D/peak-startup.txt" 2>&1
stage complete
