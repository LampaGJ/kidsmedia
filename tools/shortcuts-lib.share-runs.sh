#!/usr/bin/env bash
# @pocTriage: a committed measurement driver for tools/shortcuts-lib.sh on the Mac Studio (it drives the Shortcuts app, it transforms no data); stays in tools/.
# Runs N cycles on the throwaway name KidsMediaLibProbe2 only: create, share, one read-only fetch of Apple's record API, delete by exact name.
#   tools/shortcuts-lib.share-runs.sh <runs> <out dir> [create-flag] [share-flag] [delete-flag]
# Each flag is one of: press (the default), --no-press, --always-allow. Writes into <out dir>: runs.jsonl (one line per cycle), run-trace.jsonl (one line per
# library-command run: alerts seen and answered, clipboard change counts, public.url, exit, seconds) and links.txt (every link id made). Hands off the keyboard and mouse.
# Exit 0 when every cycle returned a link of the right form and the record API answered 200 with a name; a failed cycle does not stop the others.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIB="$ROOT/tools/shortcuts-lib.sh"
RUNS="${1:?runs}"; OUT="${2:?out dir}"; shift 2
fl() { [ "${1:-press}" = press ] && echo "" || echo "$1"; }
CF=$(fl "${1:-}"); SF=$(fl "${2:-}"); DF=$(fl "${3:-}")
NAME=KidsMediaLibProbe2
LINK_RE='^https://www\.icloud\.com/shortcuts/[0-9a-f]{32}$'
mkdir -p "$OUT"; export KMLIB_RUN_LOG="$OUT/run-trace.jsonl"
TMP=$(mktemp); trap 'command rm -f "$TMP"' EXIT
miss=0
[ "$(shortcuts list | grep -Fxc "$NAME")" = 0 ] || { echo "ABORT: $NAME already exists" >&2; exit 1; }
for i in $(seq 1 "$RUNS"); do
  T0=$SECONDS
  # shellcheck disable=SC2086
  c=$("$LIB" $CF create "$NAME" 2>&1); crc=$?
  sleep 2
  s=$("$LIB" $SF share "$NAME" 2>&1); src=$?
  link=""; http=""; rname=""
  if [ "$src" = 0 ] && [[ "$s" =~ $LINK_RE ]]; then
    link="$s"; echo "${link##*/}" >> "$OUT/links.txt"
    http=$(curl -s -m 20 -o "$TMP" -w '%{http_code}' "https://www.icloud.com/shortcuts/api/records/${link##*/}")
    rname=$(node -e 'try{const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String((d.fields&&d.fields.name&&d.fields.name.value)||""))}catch(e){}' "$TMP")
  fi
  sleep 1
  d=$("$LIB" $DF delete "$NAME" 2>&1); drc=$?
  sleep 2
  ok=0; [ -n "$link" ] && [ "$http" = 200 ] && [ -n "$rname" ] && [ "$crc" = 0 ] && [ "$drc" = 0 ] && ok=1
  [ "$ok" = 1 ] || miss=$((miss + 1))
  node -e 'process.stdout.write(JSON.stringify({run:+process.argv[1],createExit:+process.argv[2],shareExit:+process.argv[3],link:process.argv[4]||null,recordHttp:process.argv[5]||null,recordName:process.argv[6]||null,deleteExit:+process.argv[7],shareOutput:process.argv[3]==="0"?"link":process.argv[8].slice(0,200),seconds:+process.argv[9],ok:process.argv[10]==="1"})+"\n")' "$i" "$crc" "$src" "$link" "$http" "$rname" "$drc" "$s" "$((SECONDS - T0))" "$ok" | tee -a "$OUT/runs.jsonl"
done
echo "$miss of $RUNS cycles missed" >&2
exit $((miss > 0))
