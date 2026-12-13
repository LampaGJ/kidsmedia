#!/bin/bash
# runs ON THE BOX as kidsmedia: interleaved A/B of the import alone (full "import pyatv" against the Companion-only import through the stub
# parent), 5 rounds each, so drift in the box's load hits both sides the same. The time is measured inside the process (monotonic).
cd /srv/state/atv-slim-spike || exit 1
PY=/opt/kidsmedia-atv/venv/bin/python
P=import-ab.progress.jsonl
: > import-ab.txt
st() { printf '{"job":"atv-slim-import-ab","stage":"%s","at":"%s"}\n' "$1" "$(date -u +%FT%TZ)" >> $P; }
echo "load at start: $(cat /proc/loadavg)" >> import-ab.txt
for i in 1 2 3 4 5; do
  for mode in full lean; do
    st "$mode-$i"
    nice -n 19 $PY -I rung3-probe.py $mode 2>&1 | cut -c1-230 | sed "s/^/round$i /" >> import-ab.txt
  done
done
st complete
echo "load at end: $(cat /proc/loadavg)" >> import-ab.txt
