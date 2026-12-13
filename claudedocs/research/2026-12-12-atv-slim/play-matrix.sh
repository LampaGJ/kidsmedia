#!/bin/bash
# runs ON THE BOX as kidsmedia: play up to the (stubbed) launch, before and after this change, cold (page cache dropped) and warm,
# with peak memory and the wall time of the whole process (teardown included)
cd /srv/state/atv-slim-spike || exit 1
PY=/opt/kidsmedia-atv/venv/bin/python
P=play-matrix.progress.jsonl
: > play-matrix.txt
st() { printf '{"job":"atv-slim-play-matrix","stage":"%s","at":"%s"}\n' "$1" "$(date -u +%FT%TZ)" >> $P; }
one() { # mode, label
  st "$2-start"
  nice -n 19 $PY peak.py $PY -I measure-play.py "$1" 2>&1 | sed "s/^/$2 /" >> play-matrix.txt
  st "$2-done"
}
for mode in before after; do
  sudo -n sh -c 'sync; echo 3 > /proc/sys/vm/drop_caches'
  one $mode "$mode-cold"
  one $mode "$mode-warm1"
  one $mode "$mode-warm2"
done
st complete
