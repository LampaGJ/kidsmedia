#!/bin/bash
# runs ON THE BOX as kidsmedia: the scan before (the bridge of commit ad93b48) and after, cold (page cache dropped) and warm,
# as the service user and niced, as the service runs it. The pairing file is a path that does not exist: the live one is never read.
cd /srv/state/atv-slim-spike || exit 1
PY=/opt/kidsmedia-atv/venv/bin/python
P=scan-matrix.progress.jsonl
: > scan-matrix.txt
st() { printf '{"job":"atv-slim-scan-matrix","stage":"%s","at":"%s"}\n' "$1" "$(date -u +%FT%TZ)" >> $P; }
one() { # script, label
  st "$2-start"
  sudo -n -u kidsmediastate nice -n 19 $PY /srv/state/atv-slim-spike/peak.py $PY -I /srv/state/atv-slim-spike/$1 scan --json --storage /srv/state/atv-slim-spike/none.conf 2>&1 | sed "s/^/$2 /" | cut -c1-120 >> scan-matrix.txt
  st "$2-done"
}
for pair in before:old_atv_bridge.py after:atv_bridge.py; do
  label=${pair%%:*}; script=${pair#*:}
  sudo -n sh -c 'sync; echo 3 > /proc/sys/vm/drop_caches'
  one $script "$label-cold"
  one $script "$label-warm1"
  one $script "$label-warm2"
done
st complete
