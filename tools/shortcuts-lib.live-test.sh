#!/usr/bin/env bash
# @pocTriage: a committed live test of tools/shortcuts-lib.sh on the Mac Studio (it drives the Shortcuts app, it transforms no data); stays in tools/.
# Live test of tools/shortcuts-lib.sh on THROWAWAY shortcuts only: it creates KidsMediaLibProbe, renames it to KidsMediaLibProbe2, makes the folder
# KidsMediaLibProbeFolder, moves the probe into it, shares it (one read-only fetch of Apple's record API before the delete, one after), deletes it by exact name,
# and runs the negative test (a name that does not exist). It touches no other shortcut. No action deletes a folder, so the empty folder stays.
# Needs the helper installed (tools/shortcuts-lib.sh install). Takes about 2 minutes; hands off the keyboard and mouse. Prints one line per step; exit 0 when every step held.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIB="$ROOT/tools/shortcuts-lib.sh"
P1=KidsMediaLibProbe; P2=KidsMediaLibProbe2; FOLDER=KidsMediaLibProbeFolder
LINK_RE='^https://www\.icloud\.com/shortcuts/[0-9a-f]{32}$'
FAILED=0
note() { echo "$*"; }
ok() { if [ "$1" = 0 ]; then note "PASS $2"; else note "FAIL $2"; FAILED=$((FAILED + 1)); fi; }
names() { shortcuts list | grep -c '^KidsMediaLib'; }
record() { # record <id>: one read-only fetch of Apple's record API
  curl -s -m 20 -o "$TMP" -w '%{http_code}' "https://www.icloud.com/shortcuts/api/records/$1"
}
TMP=$(mktemp); trap 'command rm -f "$TMP"' EXIT
note "start: $(shortcuts list | wc -l | tr -d ' ') shortcuts, $(names) names starting KidsMediaLib: $(shortcuts list | grep '^KidsMediaLib' | tr '\n' ' ')"
for n in $P1 $P2; do [ "$(shortcuts list | grep -Fxc "$n")" = 0 ] || { note "ABORT: $n already exists"; exit 1; }; done

S=$SECONDS; out=$("$LIB" create $P1 2>&1); rc=$?; note "[create $P1] rc=$rc $((SECONDS - S))s: $out"; sleep 2
ok "$([ "$rc" = 0 ] && [ "$(shortcuts list | grep -Fxc $P1)" = 1 ] && echo 0 || echo 1)" "create: 'shortcuts list' shows $P1 once"
S=$SECONDS; out=$("$LIB" rename $P1 $P2 2>&1); rc=$?; note "[rename] rc=$rc $((SECONDS - S))s: $out"; sleep 2
ok "$([ "$rc" = 0 ] && [ "$(shortcuts list | grep -Fxc $P2)" = 1 ] && [ "$(shortcuts list | grep -Fxc $P1)" = 0 ] && echo 0 || echo 1)" "rename: $P2 once, $P1 gone"
if [ "$(shortcuts list --folders | grep -Fxc $FOLDER)" = 0 ]; then
  S=$SECONDS; out=$("$LIB" folder $FOLDER 2>&1); rc=$?; note "[folder] rc=$rc $((SECONDS - S))s: $out"; sleep 2
  ok "$([ "$rc" = 0 ] && [ "$(shortcuts list --folders | grep -Fxc $FOLDER)" = 1 ] && echo 0 || echo 1)" "folder: $FOLDER listed once"
else note "[folder] $FOLDER already exists: not created again"; fi
S=$SECONDS; out=$("$LIB" move $P2 $FOLDER 2>&1); rc=$?; note "[move] rc=$rc $((SECONDS - S))s: $out"; sleep 2
ok "$([ "$rc" = 0 ] && [ "$(shortcuts list --folder-name $FOLDER | grep -Fxc $P2)" = 1 ] && echo 0 || echo 1)" "move: $P2 is in $FOLDER"
S=$SECONDS; LINK=$("$LIB" share $P2 2>&1); rc=$?; note "[share] rc=$rc $((SECONDS - S))s: $LINK"
ok "$([ "$rc" = 0 ] && [[ "$LINK" =~ $LINK_RE ]] && echo 0 || echo 1)" "share: a link of the right form"
ID="${LINK##*/}"; code=$(record "$ID"); nm=$(node -e 'try{const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(d.fields&&d.fields.name&&d.fields.name.value)+" deleted="+d.deleted)}catch(e){process.stdout.write("not json")}' "$TMP")
note "[record before delete] http=$code name/deleted=$nm"
ok "$([ "$code" = 200 ] && [[ "$nm" == "$P2 deleted=false" ]] && echo 0 || echo 1)" "the link is live before the delete (HTTP 200, name $P2)"
S=$SECONDS; out=$("$LIB" delete $P2 2>&1); rc=$?; note "[delete] rc=$rc $((SECONDS - S))s: $out"; sleep 2
ok "$([ "$rc" = 0 ] && [ "$(shortcuts list | grep -Fxc $P2)" = 0 ] && echo 0 || echo 1)" "delete: $P2 gone from the library"
code=$(record "$ID"); nm=$(node -e 'try{const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(d.fields&&d.fields.name&&d.fields.name.value)+" deleted="+d.deleted)}catch(e){process.stdout.write("not json")}' "$TMP")
note "[record after delete] http=$code name/deleted=$nm"
ok "$([ "$code" = 200 ] && echo 0 || echo 1)" "the link still answers after the library copy was deleted (HTTP 200)"
before=$(shortcuts list | wc -l)
out=$("$LIB" delete KidsMediaLibNoSuchName 2>&1); rc=$?; note "[negative: the command, missing name] rc=$rc: $out"
ok "$([ "$rc" = 1 ] && [[ "$out" == ERROR:* ]] && echo 0 || echo 1)" "negative: the command prints ERROR: and exits 1"
wd=$(mktemp -d); printf 'delete\tKidsMediaLibNoSuchName\t-\t-' > "$wd/in.txt"   # the input file name must end in .txt, or the run reads it as a file, not as text
perl -e 'alarm(90); exec @ARGV' shortcuts run KidsMediaLib --input-path "$wd/in.txt" --output-path "$wd/out.txt"; res=$(cat "$wd/out.txt" 2>/dev/null); command rm -rf "$wd"
note "[negative: the helper itself, missing name] $res"
ok "$([[ "$res" == "ERROR: expected exactly 1 shortcut named KidsMediaLibNoSuchName, found 0"* ]] && [ "$(shortcuts list | wc -l)" = "$before" ] && echo 0 || echo 1)" "negative: the helper itself stops with ERROR: and the library size is unchanged"
note "end: $(shortcuts list | wc -l | tr -d ' ') shortcuts; names starting KidsMediaLib: $(shortcuts list | grep '^KidsMediaLib' | tr '\n' ' '); folders: $(shortcuts list --folders | grep '^KidsMediaLib' | tr '\n' ' ')"
ok "$([ "$(shortcuts list | grep '^KidsMediaLib' | grep -Fxvc KidsMediaLib)" = 0 ] && echo 0 || echo 1)" "no name starting KidsMediaLib is left except KidsMediaLib itself"
note "$FAILED step(s) failed"
exit $((FAILED > 0))
