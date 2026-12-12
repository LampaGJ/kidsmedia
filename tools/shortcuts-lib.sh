#!/usr/bin/env bash
# @pocTriage: a committed command-line tool that drives the Shortcuts app on this Mac (it manages the Shortcuts library, it transforms no data); stays in tools/.
# Manages the Shortcuts library from the command line, with the Shortcuts app's own library actions that the `shortcuts` command does not expose.
# It runs ONE helper shortcut, KidsMediaLib (built by shortcuts/dev/gen_lib_helper.py), through
#   shortcuts run KidsMediaLib --input-path <file> --output-path <file>
# Runs on the Mac Studio in the logged-in GUI session. Needs Accessibility for the app that runs it (the watcher presses the alerts).
#
#   tools/shortcuts-lib.sh [--dry-run] create <name>            new empty shortcut
#   tools/shortcuts-lib.sh [--dry-run] folder <name>            new folder
#   tools/shortcuts-lib.sh [--dry-run] share <name>             iCloud link of the shortcut; prints the link
#   tools/shortcuts-lib.sh [--dry-run] delete <name>            delete the shortcut (exact name; it must exist exactly once)
#   tools/shortcuts-lib.sh [--dry-run] rename <name> <new>
#   tools/shortcuts-lib.sh [--dry-run] move <name> <folder>
#   tools/shortcuts-lib.sh [--dry-run] attrs get <name> <attr>  one of: receivesInputFromSearch showInShareSheet showOnWatch pinInMenuBar onScreenContent quickActions allowWhenLocked
#   tools/shortcuts-lib.sh [--dry-run] attrs set <name> <attr> on|off   direct route (tools/shortcuts-attrs.sh): only KidsMedia* names; receivesInputFromSearch is read only
#   tools/shortcuts-lib.sh install [--replace]                  sign shortcuts/dev/lib-helper/KidsMediaLib.xml and import it (one Add Shortcut click)
#   tools/shortcuts-lib.sh doctor                               Accessibility, the helper in the library, a run of delete on a name that does not exist
#
# --dry-run prints the payload the helper would get and exits before anything touches the library or the screen.
# --no-press runs the watcher in observe-only mode: it records the alerts and presses nothing (a run that raises an alert then stops at its bound).
# --always-allow makes the watcher press Always Allow, once per kind of alert, for the helper KidsMediaLib only (never on a delete run, never Delete Always).
# KMLIB_RUN_LOG=<file> appends one JSON line per run: the alerts seen and answered, the clipboard change counts, whether public.url is present, the exit, the seconds.
# Stdout is the result (the link for share, the setting for attrs get, else one status line). A failure prints "ERROR: ..." on stderr and exits 1; usage errors exit 2.
# A name is matched exactly, twice: here against `shortcuts list`, and again inside the helper, which counts the shortcuts with that name and stops
# unless the count is exactly 1. A name that is missing or that exists twice changes nothing.
# The watcher (tools/share-shortcut-icloud.js watch) runs only while the helper runs, for at most 120 s. It presses Allow Once (never Always Allow) on a Privacy
# alert that names KidsMediaLib (Delete, never Delete Always, on the alert of a delete run), and Share on a Create iCloud Link sheet, each by role and exact title, and presses Don't Allow on anything of the helper still open at the end.
# KMLIB_TIMEOUT (seconds, default 100, at most 115) bounds the helper run.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
JXA="$ROOT/tools/share-shortcut-icloud.js"
HELPER="KidsMediaLib"
HELPER_XML="$ROOT/shortcuts/dev/lib-helper/KidsMediaLib.xml"
SHORTCUTS_BUNDLE="com.apple.shortcuts"
LINK_RE='^https://www\.icloud\.com/shortcuts/[0-9a-f]{32}$'
ATTRS="receivesInputFromSearch showInShareSheet showOnWatch pinInMenuBar onScreenContent quickActions allowWhenLocked"
TIMEOUT="${KMLIB_TIMEOUT:-100}"
case "$TIMEOUT" in ''|*[!0-9]*) TIMEOUT=100 ;; esac
[ "$TIMEOUT" -gt 115 ] && TIMEOUT=115

DRY=0
WORK=""; WPID=""; PREV_FRONT=""
CLIP_FILE=""; CLIP_WAS_TEXT=0; CLIP_TOUCHED=0
WATCH_MODE=press; RUN_ACTIVE=0; RUN_T0=0; HELPER_RC=""; WATCH=""; RESULT=""; PB_BEFORE=""; PB_AFTER=""; PB_FINAL=""; PB_URL=""; PB_POLLS=0; LINK=""
usage() { sed -n '3,26p' "$0" >&2; exit 2; }
fail() { echo "ERROR: $*" >&2; exit 1; }
bad() { echo "usage error: $*" >&2; exit 2; }

write_run_log() { # one JSON line per run, when KMLIB_RUN_LOG names a file
  [ -n "${KMLIB_RUN_LOG:-}" ] && [ "$RUN_ACTIVE" = 1 ] || return 0
  node -e '
const a = process.argv.slice(1); const o = {};
for (const kv of a) { const i = kv.indexOf("="); o[kv.slice(0, i)] = kv.slice(i + 1); }
let w = null; try { w = JSON.parse(o.watch); } catch (e) {}
const line = { at: new Date().toISOString(), op: o.op, name: o.name, mode: o.mode, helperExit: o.helperRc === "" ? null : Number(o.helperRc), exit: Number(o.exit), seconds: Number(o.seconds),
  result: o.result.slice(0, 160), link: o.link || null,
  watcher: w && { mode: w.mode, endedBy: w.ended, seconds: w.seconds, alertsSeen: w.alertsSeen, pressed: w.pressed },
  pasteboard: o.op === "share" ? { changeCountBeforeRun: o.pbBefore === "" ? null : Number(o.pbBefore), changeCountAfterRun: o.pbAfter === "" ? null : Number(o.pbAfter), changeCountFinal: o.pbFinal === "" ? null : Number(o.pbFinal), publicUrlPresent: o.pbUrl === "1", pollsNeeded: Number(o.pbPolls) } : null };
require("fs").appendFileSync(o.file, JSON.stringify(line) + "\n");
' "file=$KMLIB_RUN_LOG" "op=$HOP" "name=$F1" "mode=$WATCH_MODE" "helperRc=$HELPER_RC" "exit=$1" "seconds=$((SECONDS - RUN_T0))" "result=$RESULT" "link=$LINK" "watch=$WATCH" "pbBefore=$PB_BEFORE" "pbAfter=$PB_AFTER" "pbFinal=$PB_FINAL" "pbUrl=$PB_URL" "pbPolls=$PB_POLLS" 2>/dev/null
}
cleanup() {
  local code=$?
  write_run_log "$code"
  [ -n "$WPID" ] && kill "$WPID" 2>/dev/null
  if [ "$CLIP_TOUCHED" = 1 ]; then
    if [ "$CLIP_WAS_TEXT" = 1 ]; then /usr/bin/pbcopy < "$CLIP_FILE"; else printf '' | /usr/bin/pbcopy; fi
  fi
  [ -n "$WORK" ] && command rm -rf "$WORK"
  if [ -n "$PREV_FRONT" ]; then
    now=$(osascript -e 'tell application "System Events" to get bundle identifier of first process whose frontmost is true' 2>/dev/null || true)
    [ "$now" != "$PREV_FRONT" ] && open -b "$PREV_FRONT" >/dev/null 2>&1
  fi
}
trap cleanup EXIT

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    --no-press) WATCH_MODE=observe; shift ;;
    --always-allow) WATCH_MODE=always; shift ;;
    *) break ;;
  esac
done
[ $# -ge 1 ] || usage
OP="$1"; shift
case "$OP" in -h|--help) usage ;; esac

check_text() { # check_text <label> <value>: non-empty, no tab, no newline
  [ -n "$2" ] || bad "$1 is empty"
  case "$2" in *$'\t'*|*$'\n'*|*$'\r'*) bad "$1 holds a tab or a newline" ;; esac
}
check_attr() { case " $ATTRS " in *" $1 "*) ;; *) bad "unknown attribute '$1' (one of: $ATTRS)" ;; esac; }

# ---- parse the op into the four helper fields -------------------------------------------------------------------------------
HOP=""; F1="-"; F2="-"; F3="-"; NEEDS=""   # NEEDS: existing = the shortcut must exist once; new = it must not exist; folder = the folder must exist
case "$OP" in
  create)  [ $# -eq 1 ] || bad "create <name>"; check_text name "$1"; HOP=create; F1="$1"; NEEDS=new ;;
  folder)  [ $# -eq 1 ] || bad "folder <name>"; check_text name "$1"; HOP=folder; F1="$1"; NEEDS=newfolder ;;
  share)   [ $# -eq 1 ] || bad "share <name>"; check_text name "$1"; HOP=share; F1="$1"; NEEDS=existing ;;
  delete)  [ $# -eq 1 ] || bad "delete <name>"; check_text name "$1"; HOP=delete; F1="$1"; NEEDS=existing ;;
  rename)  [ $# -eq 2 ] || bad "rename <name> <new>"; check_text name "$1"; check_text new "$2"; HOP=rename; F1="$1"; F2="$2"; NEEDS=existing ;;
  move)    [ $# -eq 2 ] || bad "move <name> <folder>"; check_text name "$1"; check_text folder "$2"; HOP=move; F1="$1"; F2="$2"; NEEDS=existing ;;
  attrs)
    sub="${1:-}"; shift || true
    case "$sub" in
      get) [ $# -eq 2 ] || bad "attrs get <name> <attr>"; check_text name "$1"; check_attr "$2"; HOP=attrget; F1="$1"; F2="$2"; NEEDS=existing ;;
      set) [ $# -eq 3 ] || bad "attrs set <name> <attr> on|off"; check_text name "$1"; check_attr "$2"
           case "$3" in on|off) ;; *) bad "state must be on or off" ;; esac
           HOP=attrset; F1="$1"; F2="$2"; F3="$3"; NEEDS=existing ;;
      *) bad "attrs get|set" ;;
    esac ;;
  install|doctor) ;;
  *) usage ;;
esac

if [ "$DRY" = 1 ]; then
  [ -n "$HOP" ] || bad "--dry-run applies to the library ops, not to $OP"
  printf 'dry run: nothing touched\nhelper : %s\npayload: %s\\t%s\\t%s\\t%s\nguard  : %s\n' "$HELPER" "$HOP" "$F1" "$F2" "$F3" "$NEEDS"
  case "$HOP" in attrget|attrset) echo "route  : tools/shortcuts-attrs.sh (WorkflowKit in our own process; the helper is not run and the screen is not touched)" ;; esac
  exit 0
fi

# ---- attrs: the direct route (WorkflowKit in our own process) --------------------------------------------------------------
# Shortcuts refuses to import a helper that holds Get or Set Shortcut Attributes, so attrs uses neither the helper nor the screen.
# get reads a sqlite backup of the library; set writes the live library and only for shortcuts named KidsMedia*.
# Evidence and unknowns: claudedocs/research/2026-12-12-shortcuts-attrs-direct/README.md
if [ "$HOP" = attrget ] || [ "$HOP" = attrset ]; then
  ATTRS_TOOL="$ROOT/tools/shortcuts-attrs.sh"
  attr_json() { printf '%s\n' "$1" | grep '^{' | tail -1; }
  attr_state() { python3 -I -c 'import json,sys; print("on" if json.loads(sys.stdin.read())["attributes"][sys.argv[1]] else "off")' "$F2"; }
  if [ "$HOP" = attrget ]; then
    out=$("$ATTRS_TOOL" get "$F1" 2>&1) || fail "attrs get: $out"
    attr_json "$out" | attr_state || fail "attrs get: no $F2 in the answer"
    exit 0
  fi
  out=$("$ATTRS_TOOL" set "$F1" "$F2" "$F3" --live 2>&1) || fail "attrs set: $out"
  got=$(attr_json "$out" | attr_state) || fail "attrs set: no $F2 in the answer"
  [ "$got" = "$F3" ] || fail "attrs set: asked for $F3, the library reads $got"
  echo "set $F1: $F2 is $got"
  exit 0
fi

# ---- device guard: everything below touches this Mac --------------------------------------------------------------------------
shortcuts list >/dev/null 2>&1 || fail "'shortcuts list' does not work in this shell"
[ -f "$JXA" ] || fail "missing $JXA"
WORK=$(mktemp -d)
RUN_T0=$SECONDS
PREV_FRONT=$(osascript -e 'tell application "System Events" to get bundle identifier of first process whose frontmost is true' 2>/dev/null || true)
osascript -e 'display notification "Shortcuts library tool running: hands off the keyboard and mouse" with title "KidsMediaLib"' >/dev/null 2>&1 || true

count_exact() { shortcuts list 2>/dev/null | grep -Fxc -- "$1"; }
count_folder() { shortcuts list --folders 2>/dev/null | grep -Fxc -- "$1"; }
helper_present() { [ "$(count_exact "$HELPER")" = 1 ]; }

jxa() { perl -e 'alarm(60); exec @ARGV' osascript -l JavaScript "$JXA" "$@"; }

accessibility_ok() {
  local o; o=$(jxa surfaces 2>&1); [[ "$o" == *'"ok":true'* ]]
}

# run_helper <HOP> <f1> <f2> <f3>: runs the helper under the watcher; sets RESULT; returns 0 when the run returned text
run_helper() {
  local stop="$WORK/stop" in="$WORK/in.txt" outf="$WORK/out.txt" trace="${KMLIB_TRACE:-$WORK/trace.jsonl}" rc
  printf '%s\t%s\t%s\t%s' "$1" "$2" "$3" "$4" > "$in"
  perl -e 'alarm(125); exec @ARGV' osascript -l JavaScript "$JXA" watch 120 "$stop" "$HELPER" "$trace" "$1" "$WATCH_MODE" > "$WORK/watch.json" 2>&1 &
  WPID=$!
  perl -e "alarm($TIMEOUT); exec @ARGV" shortcuts run "$HELPER" --input-path "$in" --output-path "$outf" > "$WORK/run.log" 2>&1; rc=$?; HELPER_RC=$rc
  : > "$stop"
  for _ in $(seq 1 30); do kill -0 "$WPID" 2>/dev/null || break; sleep 0.5; done
  kill "$WPID" 2>/dev/null; wait "$WPID" 2>/dev/null; WPID=""
  WATCH=$(cat "$WORK/watch.json" 2>/dev/null)
  [ -n "${KMLIB_LOG:-}" ] && { echo "watcher: $WATCH" >> "$KMLIB_LOG"; }
  if [ "$rc" -eq 142 ]; then RESULT="ERROR: the helper run did not return within ${TIMEOUT} s (it was cut off; watcher: $WATCH)"; return 1; fi
  if [ "$rc" -ne 0 ]; then RESULT="ERROR: shortcuts run exited $rc: $(head -c 300 "$WORK/run.log")"; return 1; fi
  RESULT=$(cat "$outf" 2>/dev/null)
  [ -n "$RESULT" ] || { RESULT="ERROR: the helper returned no text (watcher: $WATCH)"; return 1; }
  return 0
}

# ---- install -------------------------------------------------------------------------------------------------------------------
if [ "$OP" = install ]; then
  REPLACE=0; [ "${1:-}" = "--replace" ] && REPLACE=1
  [ -f "$HELPER_XML" ] || fail "missing $HELPER_XML"
  accessibility_ok || fail "Accessibility is not granted to this shell (System Settings > Privacy & Security > Accessibility), or Shortcuts does not answer"
  if helper_present; then
    [ "$REPLACE" = 1 ] || fail "$HELPER is already in the library (use install --replace to import the current build over it)"
    jxa delete "$HELPER" >/dev/null || fail "could not delete the old $HELPER"
    for _ in $(seq 1 30); do [ "$(count_exact "$HELPER")" = 0 ] && break; sleep 1; done
  fi
  [ "$(count_exact "$HELPER")" = 0 ] || fail "the library holds $(count_exact "$HELPER") shortcuts named $HELPER; not touching them"
  command cp "$HELPER_XML" "$WORK/$HELPER-unsigned.shortcut"
  shortcuts sign --mode anyone --input "$WORK/$HELPER-unsigned.shortcut" --output "$WORK/$HELPER.shortcut" >/dev/null 2>&1 || fail "shortcuts sign failed"
  open -b "$SHORTCUTS_BUNDLE" "$WORK/$HELPER.shortcut" || fail "could not open the signed helper with Shortcuts"
  sleep 3
  jxa add-shortcut "$HELPER" >/dev/null 2>&1   # the add itself is judged by `shortcuts list` below: the window can close late
  for _ in $(seq 1 30); do helper_present && break; sleep 1; done
  jxa close-import "$HELPER" >/dev/null 2>&1
  helper_present || fail "$HELPER is not in 'shortcuts list' after the Add Shortcut click (an import refusal shows as a sheet in the import window)"
  echo "installed: $HELPER"
  exit 0
fi

# ---- doctor --------------------------------------------------------------------------------------------------------------------
if [ "$OP" = doctor ]; then
  bad_n=0
  if accessibility_ok; then echo "ok   Accessibility: the Shortcuts window tree can be read"; else echo "FAIL Accessibility: not granted to this shell, or Shortcuts does not answer"; bad_n=$((bad_n + 1)); fi
  if helper_present; then echo "ok   helper: $HELPER is in the library once"; else echo "FAIL helper: $HELPER is not in the library exactly once (run: tools/shortcuts-lib.sh install)"; bad_n=$((bad_n + 1)); fi
  if [ "$bad_n" = 0 ]; then
    ghost="KidsMediaLibDoctorNoSuchName"
    if ! run_helper delete "$ghost" - - ; then echo "FAIL dry run: $RESULT"; bad_n=$((bad_n + 1));
    elif [[ "$RESULT" == "ERROR: expected exactly 1 shortcut named $ghost, found 0"* ]]; then echo "ok   dry run: delete of a missing name stopped with: $RESULT";
    else echo "FAIL dry run: the helper answered '$RESULT' for a name that does not exist"; bad_n=$((bad_n + 1)); fi
  fi
  exit "$bad_n"
fi

# ---- the library ops -------------------------------------------------------------------------------------------------------------
RUN_ACTIVE=1
helper_present || fail "$HELPER is not in the library exactly once; run: tools/shortcuts-lib.sh install"
case "$NEEDS" in
  existing)  n=$(count_exact "$F1"); [ "$n" = 1 ] || fail "expected exactly 1 shortcut named '$F1' in 'shortcuts list', found $n; nothing was changed" ;;
  new)       n=$(count_exact "$F1"); [ "$n" = 0 ] || fail "a shortcut named '$F1' already exists ($n); nothing was changed" ;;
  newfolder) n=$(count_folder "$F1"); [ "$n" = 0 ] || fail "a folder named '$F1' already exists ($n); nothing was changed" ;;
esac
[ "$HOP" = move ] && { n=$(count_folder "$F2"); [ "$n" = 1 ] || fail "expected exactly 1 folder named '$F2' in 'shortcuts list --folders', found $n; nothing was changed"; }

pb_probe() { # pb_probe: sets PB_NOW (change count) and PB_NOW_URL (the public.url string when it is an iCloud link, else empty); prints no clipboard text
  local o; o=$(jxa pasteboard 2>/dev/null | node -e 'try { const d = JSON.parse(require("fs").readFileSync(0, "utf8")); const t = d.types.find((x) => x.type === "public.url"); const u = t && t.string && /^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/.test(t.string) ? t.string : ""; process.stdout.write(d.changeCount + " " + u); } catch (e) {}')
  PB_NOW="${o%% *}"; PB_NOW_URL=""; [[ "$o" == *" "* ]] && PB_NOW_URL="${o#* }"
}
if [ "$HOP" = share ]; then   # the helper leaves the link on the clipboard: keep the old clipboard, put a sentinel there, restore at exit
  CLIP_FILE="$WORK/clip.txt"; /usr/bin/pbpaste > "$CLIP_FILE"
  if osascript -e 'clipboard info' 2>/dev/null | grep -Eq 'utf8|string|ut16|TEXT'; then CLIP_WAS_TEXT=1; fi
  printf '%s' "shortcuts-lib-pending-$$" | /usr/bin/pbcopy; CLIP_TOUCHED=1
  pb_probe; PB_BEFORE="$PB_NOW"
fi
run_helper "$HOP" "$F1" "$F2" "$F3"; HRC=$?
if [ "$HOP" = share ]; then pb_probe; PB_AFTER="$PB_NOW"; fi
[ "$HRC" = 0 ] || { echo "$RESULT" >&2; exit 1; }
case "$RESULT" in ERROR:*) echo "$RESULT" >&2; exit 1 ;; esac
if [ "$HOP" = share ]; then
  # the link lands on the clipboard as a URL item (public.url) with no plain-text flavour, so pbpaste is empty: read the URL flavour
  PB_POLLS=1; PB_FINAL="$PB_NOW"
  while [ -z "$PB_NOW_URL" ] && [ "$PB_POLLS" -lt 10 ]; do sleep 1; pb_probe; PB_POLLS=$((PB_POLLS + 1)); PB_FINAL="$PB_NOW"; done
  [ -n "$PB_NOW_URL" ] && { LINK="$PB_NOW_URL"; PB_URL=1; }
  [ -n "$LINK" ] || fail "the helper reported '$RESULT' but no iCloud link reached the clipboard"
  echo "$LINK"
  exit 0
fi
echo "$RESULT"
exit 0
