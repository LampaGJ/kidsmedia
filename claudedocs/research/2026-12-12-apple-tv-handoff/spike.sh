#!/bin/bash
# Spike for #105: can the box (Pi Zero W, armv6l, Python 3.13) run pyatv from wheels only?
# Runs ON THE BOX, in /srv/state/atv-spike/ only. Writes stage lines to progress.jsonl.
# Peak memory comes from a tiny python wrapper (no /usr/bin/time on the box).
set -u
D=/srv/state/atv-spike
cd "$D" || exit 1
P="$D/progress.jsonl"
stage() { printf '{"job":"atv-spike","stage":"%s","at":"%s"}\n' "$1" "$(date -u +%FT%TZ)" >> "$P"; }

cat > "$D/peak.py" <<'PY'
import resource, subprocess, sys, time
t = time.monotonic()
rc = subprocess.call(sys.argv[1:])
r = resource.getrusage(resource.RUSAGE_CHILDREN)
print("PEAK rc=%d wall=%.1fs maxrss=%.1fMB" % (rc, time.monotonic() - t, r.ru_maxrss / 1024.0))
sys.exit(rc)
PY

stage venv-start
rm -rf "$D/venv"
python3 "$D/peak.py" python3 -m venv "$D/venv" > "$D/venv.log" 2>&1
stage venv-done

stage pip-start
# -v prints each download URL, so the wheel sources land in pip-install.log.
python3 "$D/peak.py" "$D/venv/bin/pip" install --only-binary=:all: --no-input -v pyatv > "$D/pip-install.log" 2>&1
echo "pip rc=$?" >> "$D/pip-install.log"
stage pip-done

"$D/venv/bin/pip" freeze > "$D/freeze.txt" 2>&1
stage import-start
python3 "$D/peak.py" "$D/venv/bin/python" -X importtime -c "import pyatv, pyatv.scan; print(pyatv.__version__)" > "$D/import.log" 2>&1
# a plain wall-clock import, no -X importtime overhead
python3 "$D/peak.py" "$D/venv/bin/python" -c "import pyatv; print('pyatv', pyatv.const.__version__)" > "$D/import-plain.log" 2>&1
stage import-done

stage scan-start
python3 "$D/peak.py" "$D/venv/bin/atvremote" scan > "$D/scan.txt" 2>&1
stage scan-done
du -sh "$D/venv" > "$D/venv-size.txt" 2>&1
stage complete
