#!/usr/bin/env bash
# Reproduce the attribute-to-storage mapping. For each candidate change it makes a FRESH
# sqlite backup of the real library (read-only source), applies ONE change to the helper
# shortcut KidsMediaLib on that scratch copy through WorkflowKit (probe-attr-diff.m), and
# prints the resulting record state and which stored columns of the ZSHORTCUT row changed.
# The real library is never written. Needs a shortcut named KidsMediaLib.
# Usage: bash attr-diff.sh > results-attr-diff.txt
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
real="$HOME/Library/Shortcuts/Shortcuts.sqlite"
bin="${TMPDIR:-/tmp}/km-attr-diff-$(shasum -a 256 "$here/probe-attr-diff.m" | cut -c1-10)"
[ -x "$bin" ] || clang -fobjc-arc -framework Foundation -o "$bin" "$here/probe-attr-diff.m"
d=$(mktemp -d "${TMPDIR:-/tmp}/km-attr-diff.XXXXXX"); trap 'command rm -rf "$d"' EXIT

fresh() { command rm -f "$d"/Shortcuts.sqlite*; sqlite3 -readonly "$real" ".backup '$d/Shortcuts.sqlite'"; }
row()   { sqlite3 -line "$d/Shortcuts.sqlite" "select * from ZSHORTCUT where ZNAME='KidsMediaLib'"; }

echo "macOS $(sw_vers -productVersion), Shortcuts $(defaults read /System/Applications/Shortcuts.app/Contents/Info CFBundleShortVersionString 2>/dev/null)"
fresh; echo "== baseline"; "$bin" "$d/Shortcuts.sqlite" KidsMediaLib show | tr '\n' ' '; echo
run() {
  fresh; row > "$d/before.txt"
  printf '%-44s' "$1 $2"
  "$bin" "$d/Shortcuts.sqlite" KidsMediaLib "$1" "$2" | tr '\n' ' '; echo
  row > "$d/after.txt"
  echo "      changed columns: $(diff "$d/before.txt" "$d/after.txt" | grep '^>' | sed -E 's/^> +//; s/ = .*//' | tr '\n' ' ')"
}
echo "== one change per fresh copy"
for t in ActionExtension QuickActions MenuBar Watch ReceivesOnScreenContent NCWidget Sleep \
         ReceivesInputFromSearch WFWorkflowTypeReceivesInputFromSearch; do run addtype "$t"; done
run lock 1
run lock 0
