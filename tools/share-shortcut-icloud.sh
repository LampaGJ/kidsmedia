#!/usr/bin/env bash
# @pocTriage: a committed release tool (it drives the Shortcuts app and rewrites the one SHORTCUT_ICLOUD line of web/secure-state.js); it is not a data pipeline step and stays in tools/.
# Shares web/ca/KidsMediaSetup.shortcut to iCloud by scripting the Shortcuts app on this Mac, and records the link in web/secure-state.js.
# Runs on the Mac Studio in the logged-in GUI session (it clicks in the Shortcuts window for about a minute).
#
#   tools/share-shortcut-icloud.sh             full run: replace the library copy, share, check the link, delete the copy, check the link again, record
#   tools/share-shortcut-icloud.sh --dry-run   preflight and UI discovery only: nothing is deleted, imported, shared, or written
#   tools/share-shortcut-icloud.sh --keep      leave the imported copy in the Shortcuts library
#   tools/share-shortcut-icloud.sh --no-record stop before the write to web/secure-state.js
#   tools/share-shortcut-icloud.sh --ui        use the Share-menu route (clicks in the Shortcuts window) for the delete and share steps
#
# By default the delete and share steps run through tools/shortcuts-lib.sh (the KidsMediaLib helper shortcut, installed once with tools/shortcuts-lib.sh install);
# the import is still the Add Shortcut click, because no Shortcuts action imports a file.
#
# Steps (each is verified before the next): 1 preflight, 2 delete an old library copy named exactly KidsMediaSetup, 3 import, 4 Share > Copy iCloud Link,
# 5 read and validate the clipboard, 6 check the link is live (Apple's record API), 6b delete the library copy and check the link again, 7 record, 8 JSON summary.
# Stdout is one JSON summary; progress goes to stderr. Only a shortcut named exactly KidsMediaSetup is ever selected. Stop Sharing is never pressed.
# Exit codes: 0 done, 2 usage, 3 Accessibility not granted, 4 no enabled Copy iCloud Link item, 5 a UI element was not found in time, 6 a selection check failed,
# 7 the link is not live, 8 no link reached the clipboard, 9 the library does not hold the expected shortcut, 10 recording or the web tests failed, 1 anything else.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
JXA="$ROOT/tools/share-shortcut-icloud.js"
LIB="$ROOT/tools/shortcuts-lib.sh"
FILE="$ROOT/web/ca/KidsMediaSetup.shortcut"
STATE_JS="$ROOT/web/secure-state.js"
NAME="KidsMediaSetup"
LINK_RE='^https://www\.icloud\.com/shortcuts/[0-9a-f]{32}$'
SHORTCUTS_BUNDLE="com.apple.shortcuts"

DRY=0; KEEP=0; RECORD=1; UI=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --keep) KEEP=1 ;;
    --no-record) RECORD=0 ;;
    --ui) UI=1 ;;
    -h|--help) sed -n '3,22p' "$0"; exit 0 ;;
    *) echo "unknown flag: $a (flags: --dry-run --keep --no-record --ui)" >&2; exit 2 ;;
  esac
done

STEPS=""            # "name:seconds" pairs, joined by spaces
STEP_START=$SECONDS
step_done() { STEPS="$STEPS $1:$((SECONDS - STEP_START))"; STEP_START=$SECONDS; }
log() { echo "[${SECONDS}s] $*" >&2; }

PREV_FRONT=""; PREV_VIEW=""; PREV_SIDEBAR=""; UI_PREPARED=0
CLIP_FILE=""; CLIP_WAS_TEXT=0; CLIP_TOUCHED=0
CLEANED=0

cleanup() {
  [ "$CLEANED" = 1 ] && return; CLEANED=1
  if [ "$UI_PREPARED" = 1 ]; then
    perl -e 'alarm(60); exec @ARGV' osascript -l JavaScript "$JXA" restore "$PREV_VIEW" "" "$PREV_SIDEBAR" >/dev/null 2>&1 || log "could not restore the Shortcuts view (was: $PREV_VIEW, sidebar $PREV_SIDEBAR)"
  fi
  if [ "$CLIP_TOUCHED" = 1 ]; then
    if [ "$CLIP_WAS_TEXT" = 1 ]; then /usr/bin/pbcopy < "$CLIP_FILE"; else printf '' | /usr/bin/pbcopy; fi
  fi
  [ -n "$CLIP_FILE" ] && command rm -f "$CLIP_FILE"
  if [ -n "$PREV_FRONT" ] && [ "$PREV_FRONT" != "$SHORTCUTS_BUNDLE" ]; then open -b "$PREV_FRONT" >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

die() { # die <code> <message>
  local code="$1"; shift
  log "FAILED (exit $code): $*"
  node -e 'process.stdout.write(JSON.stringify({ ok: false, code: Number(process.argv[1]), error: process.argv[2], steps: process.argv[3].trim() }) + "\n")' "$code" "$*" "$STEPS"
  exit "$code"
}

UI_OUT=""
ui() { # ui <command> [args]: run one JXA command, bounded; a miss (exit 5) is retried up to 3 times because focus can be taken by another app mid-step
  local rc attempt=1
  while :; do
    UI_OUT=$(perl -e 'alarm(150); exec @ARGV' osascript -l JavaScript "$JXA" "$@" 2>&1); rc=$?
    [ "$rc" -eq 0 ] && return 0
    [ "$rc" -eq 142 ] && rc=5
    if [ "$rc" -eq 5 ] && [ "$attempt" -lt 3 ] && [ "$1" != "add-shortcut" ]; then
      log "ui $1: attempt $attempt missed ($UI_OUT); retrying"; attempt=$((attempt + 1)); sleep 2; continue
    fi
    case "$rc" in 3|4|5|6) ;; *) rc=1 ;; esac
    die "$rc" "ui $1 failed: $UI_OUT"
  done
}
do_delete() { # delete the library copy named exactly $NAME: through the KidsMediaLib helper, or through the context menu with --ui
  if [ "$UI" = 1 ]; then ui delete "$NAME"; else LIB_OUT=$("$LIB" delete "$NAME" 2>&1) || die 9 "delete through tools/shortcuts-lib.sh failed: $LIB_OUT"; fi
}
jfield() { node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); let v=d; for (const k of process.argv[1].split(".")) v = v==null ? v : v[k]; process.stdout.write(v==null ? "" : (typeof v === "string" ? v : JSON.stringify(v)));' "$1"; }

lib_count_exact() { shortcuts list 2>/dev/null | grep -Fxc "$NAME"; }
lib_count_prefix() { shortcuts list 2>/dev/null | grep -c "^$NAME"; }

# Wait (bounded) for `shortcuts list` to show exactly N shortcuts named exactly KidsMediaSetup.
wait_lib() { # wait_lib <N> <label>
  local i
  for i in $(seq 1 30); do
    [ "$(lib_count_exact)" = "$1" ] && return 0
    sleep 1
  done
  die 9 "$2: 'shortcuts list' does not show exactly $1 shortcut(s) named exactly $NAME after 30 s"
}

# One read-only fetch of Apple's record API; sets LIVE_HTTP, LIVE_NAME, LIVE_NOTE, LIVE_JSON.
fetch_record() { # fetch_record <id>
  local body code
  body=$(mktemp)
  code=$(curl -s -m 20 -o "$body" -w '%{http_code}' "https://www.icloud.com/shortcuts/api/records/$1" || true)
  LIVE_HTTP="$code"
  LIVE_NAME=$(node -e 'try { const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const f=d.fields||{}; process.stdout.write(d.deleted === true ? "" : String((f.name&&f.name.value)||"")); } catch (e) {}' "$body")
  LIVE_DELETED=$(node -e 'try { process.stdout.write(String(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).deleted)); } catch (e) { process.stdout.write("unknown"); }' "$body")
  LIVE_NOTE=""
  if [ "$code" = "200" ] && [ -z "$LIVE_NAME" ]; then
    LIVE_NOTE="record API answered 200 but its JSON has no fields.name.value (top-level keys: $(node -e 'try { process.stdout.write(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).join(",")); } catch (e) { process.stdout.write("not JSON"); }' "$body"))"
  fi
  command rm -f "$body"
  LIVE_JSON=$(node -e 'process.stdout.write(JSON.stringify({ http: Number(process.argv[1]) || 0, name: process.argv[2], deleted: process.argv[4], note: process.argv[3] }))' "$code" "$LIVE_NAME" "$LIVE_NOTE" "$LIVE_DELETED")
}
# live = HTTP 200 and the record's name is KidsMediaSetup; else, when the API shape differs, a plain fetch of the share page answering 200.
check_live() { # check_live <link>; returns 0 when live, sets LIVE_JSON
  local id="${1##*/}"
  fetch_record "$id"
  if [ "$LIVE_HTTP" = "200" ] && [ "$LIVE_NAME" = "$NAME" ]; then return 0; fi
  if [ "$LIVE_HTTP" = "200" ] && [ -z "$LIVE_NAME" ] && [ "$LIVE_DELETED" != "true" ]; then
    local pc
    pc=$(curl -s -m 20 -o /dev/null -w '%{http_code}' "$1" || true)
    LIVE_JSON=$(node -e 'process.stdout.write(JSON.stringify({ http: 200, name: "", note: process.argv[1], pageHttp: Number(process.argv[2]) || 0 }))' "$LIVE_NOTE" "$pc")
    [ "$pc" = "200" ] && return 0
  fi
  return 1
}

# ---- 1. preflight ----------------------------------------------------------------------------------------------
[ -f "$FILE" ] || die 9 "missing $FILE"
SHA=$(shasum -a 256 "$FILE" | cut -d' ' -f1)
shortcuts list >/dev/null 2>&1 || die 9 "'shortcuts list' does not work in this shell"
[ -f "$JXA" ] || die 9 "missing $JXA"
if [ "$UI" = 0 ]; then
  [ -f "$LIB" ] || die 9 "missing $LIB"
  [ "$(shortcuts list 2>/dev/null | grep -Fxc KidsMediaLib)" = 1 ] || die 9 "the KidsMediaLib helper is not in the library exactly once: run tools/shortcuts-lib.sh install (or use --ui for the Share-menu route)"
fi
PREV_FRONT=$(osascript -e 'tell application "System Events" to get bundle identifier of first process whose frontmost is true' 2>/dev/null || true)
osascript -e 'display notification "Sharing KidsMediaSetup: hands off the keyboard and mouse for about a minute" with title "KidsMediaSetup"' >/dev/null 2>&1 || true
open -b "$SHORTCUTS_BUNDLE" || die 9 "could not open Shortcuts"
sleep 1
if ! UI_OUT=$(perl -e 'alarm(60); exec @ARGV' osascript -l JavaScript "$JXA" preflight 2>&1); then
  if echo "$UI_OUT" | grep -q '"code":3'; then
    die 3 "Accessibility is not granted to this shell: System Settings > Privacy & Security > Accessibility, switch on the app that runs this command (Terminal, or the host app of the agent), then run it again. Detail: $UI_OUT"
  fi
  die 5 "preflight could not read the Shortcuts window: $UI_OUT"
fi
if [ "$UI" = 1 ]; then
  ui prepare
  PREV_VIEW=$(printf '%s' "$UI_OUT" | jfield viewMode); PREV_SIDEBAR=$(printf '%s' "$UI_OUT" | jfield sidebar); UI_PREPARED=1
  log "preflight ok: sha256 $SHA, library window ready (was $PREV_VIEW view, sidebar '$PREV_SIDEBAR')"
else
  log "preflight ok: sha256 $SHA, KidsMediaLib helper present (route: tools/shortcuts-lib.sh)"
fi
step_done preflight

if [ "$DRY" = 1 ] && [ "$UI" = 0 ]; then
  SHARE_PL=$("$LIB" --dry-run share "$NAME") || die 9 "tools/shortcuts-lib.sh --dry-run share failed: $SHARE_PL"
  DEL_PL=$("$LIB" --dry-run delete "$NAME") || die 9 "tools/shortcuts-lib.sh --dry-run delete failed: $DEL_PL"
  node -e 'process.stdout.write(JSON.stringify({ ok: true, dry_run: true, route: "tools/shortcuts-lib.sh", sha256: process.argv[1], share_payload: process.argv[2].split("\n")[2], delete_payload: process.argv[3].split("\n")[2], note: "The KidsMediaLib helper is in the library. Nothing deleted, imported, shared or written; the Shortcuts window was not touched.", steps: process.argv[4].trim() }, null, 1) + "\n")' "$SHA" "$SHARE_PL" "$DEL_PL" "$STEPS"
  exit 0
fi
if [ "$DRY" = 1 ]; then
  if [ "$(lib_count_exact)" -ge 1 ]; then
    ui ctx "$NAME"; CTX="$UI_OUT"
    printf '%s' "$CTX" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); const i=d.items.find(x=>x.title==="Delete…"); process.exit(i&&i.enabled?0:1)' || die 5 "the row context menu has no enabled Delete… item: $CTX"
    step_done discover_context_menu
    ui share "$NAME" discover; SHARE="$UI_OUT"
    step_done discover_share_popover
    DRY_NOTE="Share popover opened and closed; Copy iCloud Link present and enabled; row context menu offers Delete…. Nothing deleted, imported, shared or written."
  else
    ui toolbar; TB="$UI_OUT"
    printf '%s' "$TB" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8")); process.exit(d.buttons.some(b=>b.desc==="Share")?0:1)' || die 5 "the toolbar has no Share button: $TB"
    SHARE='{"copyICloudLink":"not discovered: no shortcut named exactly KidsMediaSetup in the library"}'
    step_done discover_toolbar
    DRY_NOTE="The library holds no $NAME, so the Share popover was not opened (only the toolbar Share button was confirmed). Nothing deleted, imported, shared or written."
  fi
  node -e 'process.stdout.write(JSON.stringify({ ok: true, dry_run: true, sha256: process.argv[1], share: JSON.parse(process.argv[2]), note: process.argv[3], steps: process.argv[4].trim() }, null, 1) + "\n")' "$SHA" "$SHARE" "$DRY_NOTE" "$STEPS"
  exit 0
fi

# ---- 2. remove an old library copy named exactly KidsMediaSetup ---------------------------------------------------
STEP_START=$SECONDS
if [ "$(lib_count_exact)" -ge 1 ]; then
  log "step 2: deleting the old library copy named exactly $NAME"
  do_delete
  wait_lib 0 "after delete"
else
  log "step 2: no old copy in the library"
fi
step_done delete_old_copy

# ---- 3. import ---------------------------------------------------------------------------------------------------
log "step 3: importing $FILE"
open -b "$SHORTCUTS_BUNDLE" "$FILE" || die 9 "could not open the file with Shortcuts"
ui add-shortcut "$NAME"
wait_lib 1 "after import"
[ "$(lib_count_prefix)" = "1" ] || die 9 "the library holds more than one shortcut starting with $NAME (a duplicate such as '$NAME 2'); not touching them: $(shortcuts list | grep "^$NAME" | tr '\n' '|')"
step_done import

# ---- 4 and 5. Share > Copy iCloud Link, read the clipboard -------------------------------------------------------
if [ "$UI" = 0 ]; then
  log "step 4: tools/shortcuts-lib.sh share $NAME"
  ERRF=$(mktemp)
  LINK=$("$LIB" share "$NAME" 2>"$ERRF") || { E=$(cat "$ERRF"); command rm -f "$ERRF"; die 8 "tools/shortcuts-lib.sh share failed: $E"; }
  command rm -f "$ERRF"
  [[ "$LINK" =~ $LINK_RE ]] || die 8 "tools/shortcuts-lib.sh share printed '$LINK', which is not an iCloud link"
  log "step 5: the library command printed a link: $LINK"
else
  log "step 4: Share, Copy iCloud Link"
  CLIP_FILE=$(mktemp); /usr/bin/pbpaste > "$CLIP_FILE"
  if osascript -e 'clipboard info' 2>/dev/null | grep -Eq 'utf8|string|ut16|TEXT'; then CLIP_WAS_TEXT=1; fi
  SENTINEL="share-shortcut-icloud-pending-$$"
  printf '%s' "$SENTINEL" | /usr/bin/pbcopy; CLIP_TOUCHED=1
  ui share "$NAME" copy
  LINK=""
  for i in $(seq 1 60); do
    cur=$(/usr/bin/pbpaste)
    if [[ "$cur" =~ $LINK_RE ]]; then LINK="$cur"; break; fi
    sleep 1
  done
  [ -n "$LINK" ] || die 8 "no iCloud link reached the clipboard within 60 s (clipboard held: '$(/usr/bin/pbpaste | head -c 120)')"
  log "step 5: clipboard holds a link: $LINK"
fi
step_done share_and_read_clipboard

# ---- 6. liveness before the delete -------------------------------------------------------------------------------
if check_live "$LINK"; then LIVE_BEFORE="$LIVE_JSON"; else die 7 "the link is not live before the delete: $LIVE_JSON"; fi
log "step 6: live before delete: $LIVE_BEFORE"
step_done live_before_delete

# ---- 6b. delete the library copy, then check the link again ------------------------------------------------------
LIVE_AFTER="null"; KEPT=true
if [ "$KEEP" = 0 ]; then
  log "step 6b: deleting the library copy (Stop Sharing is never pressed)"
  do_delete
  wait_lib 0 "after the final delete"
  KEPT=false
  step_done delete_shared_copy
  if check_live "$LINK"; then LIVE_AFTER="$LIVE_JSON"; else die 7 "the link no longer answers after the library copy was deleted: $LIVE_JSON (re-run with --keep)"; fi
  log "step 6b: live after delete: $LIVE_AFTER"
  step_done live_after_delete
fi

# ---- 7. record ---------------------------------------------------------------------------------------------------
RECORDED=false; TESTS="skipped"
if [ "$RECORD" = 1 ]; then
  node - "$STATE_JS" "$LINK" "$SHA" <<'JS' || die 10 "could not record the link in web/secure-state.js"
const fs = require('fs');
const [file, link, sha] = process.argv.slice(2);
const before = fs.readFileSync(file, 'utf8').split('\n');
const idx = before.map((l, i) => (/^export const SHORTCUT_ICLOUD = \{.*\};$/.test(l) ? i : -1)).filter((i) => i >= 0);
if (idx.length !== 1) throw new Error('expected exactly one SHORTCUT_ICLOUD line, found ' + idx.length);
const after = before.slice();
after[idx[0]] = "export const SHORTCUT_ICLOUD = { url: '" + link + "', sha256: '" + sha + "' };";
const changed = after.filter((l, i) => l !== before[i]).length;
if (changed > 1) throw new Error('would change ' + changed + ' lines');
fs.writeFileSync(file, after.join('\n'));
console.error('recorded: ' + (changed === 1 ? 'one line changed' : 'line already held this link and hash'));
JS
  RECORDED=true
  log "step 7: running the web tests"
  TEST_OUT=$(cd "$ROOT" && node --test --test-reporter=tap tests/lib.test.mjs 2>&1); trc=$?
  if [ "$trc" -ne 0 ] || ! printf '%s\n' "$TEST_OUT" | grep -Eq '^# fail 0$'; then
    printf '%s\n' "$TEST_OUT" | tail -25 >&2
    die 10 "node --test tests/lib.test.mjs did not report fail 0 (exit $trc)"
  fi
  TESTS=$(printf '%s\n' "$TEST_OUT" | grep -E '^# (tests|pass|fail) ' | tr '\n' ' ')
  step_done record_and_test
fi

# ---- 8. summary ---------------------------------------------------------------------------------------------------
node -e '
const [link, sha, name, before, after, kept, recorded, tests, steps, total] = process.argv.slice(1);
const o = { ok: true, dry_run: false, link, sha256: sha, library_name: name, kept_in_library: kept === "true", live_before_delete: JSON.parse(before), live_after_delete: JSON.parse(after), recorded: recorded === "true", web_tests: tests.trim(), steps: Object.fromEntries(steps.trim().split(" ").map((p) => { const [k, v] = p.split(":"); return [k, Number(v)]; })), total_seconds: Number(total) };
process.stdout.write(JSON.stringify(o, null, 1) + "\n");
' "$LINK" "$SHA" "$NAME" "$LIVE_BEFORE" "$LIVE_AFTER" "$KEPT" "$RECORDED" "$TESTS" "$STEPS" "$SECONDS"
exit 0
