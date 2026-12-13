#!/bin/bash
# runs ON THE BOX as kidsmedia: import times under the same conditions (quiet box, nice 19, -I), full and Companion-only (lean), warm x3
cd /srv/state/atv-slim-spike || exit 1
PY=/opt/kidsmedia-atv/venv/bin/python
P=import-matrix.progress.jsonl
: > import-matrix.txt
st() { printf '{"job":"atv-slim-import-matrix","stage":"%s","at":"%s"}\n' "$1" "$(date -u +%FT%TZ)" >> $P; }
echo "load at start: $(cat /proc/loadavg)" >> import-matrix.txt
for i in 1 2 3; do
  st "full-$i"; nice -n 19 $PY peak.py $PY -I -c 'import pyatv' 2>&1 | sed 's/^/full-import /' >> import-matrix.txt
done
for i in 1 2 3; do
  st "lean-$i"; nice -n 19 $PY peak.py $PY -I rung3-probe.py lean 2>&1 | sed 's/^/lean-import /' | cut -c1-200 >> import-matrix.txt
done
st complete
echo "load at end: $(cat /proc/loadavg)" >> import-matrix.txt
