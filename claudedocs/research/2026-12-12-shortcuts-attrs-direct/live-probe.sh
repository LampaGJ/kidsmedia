#!/usr/bin/env bash
# Live-library test of tools/shortcuts-attrs.sh on ONE throwaway shortcut, KidsMediaLibProbe.
# The Shortcuts app's own sidebar counts (Share Sheet, Quick Actions, Menu Bar, All Shortcuts)
# are the independent observer: they come from the running app, read through Accessibility
# without a click. Run the stages in order, each in its own call:
#   live-probe.sh stage1   count, start the notification observer, create the probe
#   live-probe.sh stage2   set pinInMenuBar on through the live route, watch the app's count
#   live-probe.sh stage3   set it off, delete the probe, stop the observer, print what it saw
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
lib="$root/tools/shortcuts-lib.sh"
NAME=KidsMediaLibProbe
STATE="${TMPDIR:-/tmp}/km-live-probe"; mkdir -p "$STATE"

counts() { # one JSON object from the app's sidebar
  osascript -l JavaScript -e '
const se = Application("System Events"); const p = se.processes.byName("Shortcuts");
const rows = p.windows[0].splitterGroups[0].scrollAreas[0].tables[0].rows();
function texts(e, d) { let r = []; let role = ""; try { role = e.role(); } catch (x) {}
  if (role === "AXStaticText") { try { r.push(String(e.value())); } catch (x) {} }
  if (d < 4) { let k = []; try { k = e.uiElements(); } catch (x) {} for (const c of k) r = r.concat(texts(c, d + 1)); }
  return r; }
const want = {"All Shortcuts": "all", "Share Sheet": "share", "Quick Actions": "quick", "Menu Bar": "menu"};
const o = {}; for (let i = 0; i < Math.min(rows.length, 10); i++) { const t = texts(rows[i], 0); if (want[t[0]]) o[want[t[0]]] = Number(t[1]); }
JSON.stringify(o)' 2>/dev/null
}
field() { jq -r ".$2" <<<"$1"; }
# wait_for <key> <value> <max seconds>: polls the app's count once a second, prints the seconds taken or "timeout"
wait_for() {
  local i=0 c
  while [ "$i" -lt "$3" ]; do
    c=$(counts); [ "$(field "$c" "$1")" = "$2" ] && { echo "${i}s (counts $c)"; return 0; }
    sleep 1; i=$((i + 1))
  done
  echo "timeout after $3 s (counts $(counts))"; return 1
}

case "${1:-}" in
  stage1)
    obs="${TMPDIR:-/tmp}/km-notify-observer"; [ -x "$obs" ] || clang -fobjc-arc -framework Foundation -o "$obs" "$here/probe-notify-observer.m"
    counts > "$STATE/before.json"; echo "before: $(cat "$STATE/before.json")"
    "$obs" 300 > "$STATE/notify.log" 2>&1 & echo $! > "$STATE/observer.pid"
    echo "create: $("$lib" create "$NAME" 2>&1)"
    all=$(field "$(cat "$STATE/before.json")" all)
    echo "app All Shortcuts $all -> $((all + 1)): $(wait_for all $((all + 1)) 20)"
    ;;
  stage2)
    menu=$(field "$(cat "$STATE/before.json")" menu)
    echo "get before: $("$lib" attrs get "$NAME" pinInMenuBar 2>&1)"
    echo "set on:     $("$lib" attrs set "$NAME" pinInMenuBar on 2>&1)"
    echo "get after (a fresh process reads a new backup): $("$lib" attrs get "$NAME" pinInMenuBar 2>&1)"
    echo "app Menu Bar $menu -> $((menu + 1)): $(wait_for menu $((menu + 1)) 25)"
    ;;
  stage3)
    menu=$(field "$(cat "$STATE/before.json")" menu); all=$(field "$(cat "$STATE/before.json")" all)
    echo "set off:    $("$lib" attrs set "$NAME" pinInMenuBar off 2>&1)"
    echo "app Menu Bar back to $menu: $(wait_for menu "$menu" 25)"
    echo "delete:     $("$lib" delete "$NAME" 2>&1)"
    echo "app All Shortcuts back to $all: $(wait_for all "$all" 20)"
    [ -f "$STATE/observer.pid" ] && kill "$(cat "$STATE/observer.pid")" 2>/dev/null
    echo "== notifications seen (shortcut or workflow names only, seconds since stage1)"; cat "$STATE/notify.log"
    echo "== library: names starting KidsMedia: $(shortcuts list | grep -c '^KidsMedia')  (probe present: $(shortcuts list | grep -Fxc "$NAME"))"
    echo "after: $(counts)"
    ;;
  *) sed -n '2,10p' "$0"; exit 64 ;;
esac
