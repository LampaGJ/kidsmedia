#!/usr/bin/env bash
# Offline test of tools/shortcuts-attrs.sh. It works on a scratch copy of the Shortcuts
# library and never writes the real one. It needs a shortcut named KidsMediaLib in the
# library (the #99 helper); without one it prints SKIP and exits 0.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
real="$HOME/Library/Shortcuts/Shortcuts.sqlite"
d=$(mktemp -d "${TMPDIR:-/tmp}/km-attrs-test.XXXXXX")
trap 'command rm -rf "$d"' EXIT

sqlite3 -readonly "$real" ".backup '$d/Shortcuts.sqlite'" || { echo "SKIP: no Shortcuts library to copy"; exit 0; }
export KM_SHORTCUTS_DB="$d/Shortcuts.sqlite"
export KM_ATTRS_NOTIFY=0
[ "$KM_SHORTCUTS_DB" != "$real" ] || { echo "FAIL: pointed at the real library"; exit 1; }

T="$here/shortcuts-attrs.sh"
NAME=KidsMediaLib
pass=0; fail=0
check() { if [ "$2" = "$3" ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL $1: got [$2] expected [$3]"; fi; }
# one attribute out of the JSON on stdin
pick() { python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"][sys.argv[1]])' "$1"; }
# the whole attribute object, keys sorted, on one line
flat() { python3 -I -c 'import json,sys; print(json.dumps(json.load(sys.stdin)["attributes"], sort_keys=True))'; }

base=$("$T" get "$NAME" 2>/dev/null) || { echo "SKIP: no shortcut named $NAME in the library"; exit 0; }
check "get returns the seven keys" "$(printf '%s' "$base" | python3 -I -c 'import json,sys; print(len(json.load(sys.stdin)["attributes"]))')" "7"
base_flat=$(printf '%s' "$base" | flat)

for a in showInShareSheet quickActions pinInMenuBar showOnWatch onScreenContent allowWhenLocked; do
  was=$(printf '%s' "$base" | pick "$a")
  if [ "$was" = True ]; then flip=off; want=False; else flip=on; want=True; fi
  "$T" set "$NAME" "$a" "$flip" --live >/dev/null 2>&1; rc=$?
  check "set $a $flip exits 0" "$rc" "0"
  now=$("$T" get "$NAME")
  check "$a reads back $want" "$(printf '%s' "$now" | pick "$a")" "$want"
  # every other attribute is unchanged
  others_ok=$(python3 -I -c '
import json,sys
b=json.loads(sys.argv[1]); n=json.load(sys.stdin)["attributes"]; a=sys.argv[2]
print(all(n[k]==b[k] for k in b if k!=a))' "$base_flat" "$a" <<<"$now")
  check "$a changes only itself" "$others_ok" "True"
  "$T" set "$NAME" "$a" "$([ "$was" = True ] && echo on || echo off)" --live >/dev/null 2>&1
  check "$a restores" "$("$T" get "$NAME" | flat)" "$base_flat"
done

"$T" set "$NAME" receivesInputFromSearch on --live >/dev/null 2>&1; check "receivesInputFromSearch is refused (exit 5)" "$?" "5"
"$T" set "Not A KidsMedia Name" quickActions on --live >/dev/null 2>&1; check "--live refuses other names (exit 65)" "$?" "65"
"$T" get "No Such Shortcut Anywhere" >/dev/null 2>&1; check "get of an unknown name exits 3" "$?" "3"
"$T" set "$NAME" quickActions on >/dev/null 2>&1; check "dry-run set exits 0" "$?" "0"
check "dry-run set leaves the (scratch) library unchanged" "$("$T" get "$NAME" | flat)" "$base_flat"

echo "shortcuts-attrs tests: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
