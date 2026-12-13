#!/usr/bin/env bash
# Offline test of tools/atv-credentials.sh (#105). Run: bash tools/atv-credentials.test.sh
# Only throwaway fake files and a fake ssh/sudo/chown/atvremote in a scratch folder: it never touches a real host, a real
# pairing file or a real Apple TV, and it fails if the fake secret ever appears in the command's output.
set -uo pipefail

here=$(cd "$(dirname "$0")" && pwd)
T="$here/atv-credentials.sh"
d=$(mktemp -d "${TMPDIR:-/tmp}/km-atvcred-test.XXXXXX")
trap 'command rm -rf "$d"' EXIT
mkdir -p "$d/bin" "$d/srchome" "$d/box" "$d/venv/bin"

SECRET=FAKE-SECRET-TOKEN-12345
GOOD="{\"version\":1,\"devices\":[{\"name\":\"fake\",\"note\":\"$SECRET\"}]}"
OLD='{"version":1,"devices":[{"name":"old-marker"}]}'

# fake ssh: skips options and --, takes the host, runs the command locally (the "box" is this scratch folder; the source host
# is the scratch home). ssh joins its arguments with spaces, as this stub does.
cat > "$d/bin/ssh" <<'EOF'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  case "$1" in
    -o|-i) shift 2 ;;
    -t|-T) shift ;;
    --) shift; break ;;
    *) break ;;
  esac
done
host=$1; shift
echo "ssh $host" >> "$KM_TEST_LOG"
case "$host" in
  srchost) HOME="$KM_TEST_SRCHOME" bash -c "$*" ;;
  *) bash -c "$*" ;;
esac
EOF
printf '#!/usr/bin/env bash\necho "sudo $*" >> "$KM_TEST_LOG"\nexec "$@"\n' > "$d/bin/sudo"
printf '#!/usr/bin/env bash\necho "chown $*" >> "$KM_TEST_LOG"\n' > "$d/bin/chown"
# fake atvremote: records its arguments and what the storage file held, then writes a pairing into it
cat > "$d/venv/bin/atvremote" <<'EOF'
#!/usr/bin/env bash
echo "atvremote $*" >> "$KM_TEST_LOG"
while [ $# -gt 0 ]; do [ "$1" = "--storage-filename" ] && f=$2; shift; done
[ -s "$f" ] && echo "preloaded: $(cat "$f")" >> "$KM_TEST_LOG"
[ -n "${KM_TEST_PAIR_FAIL:-}" ] && exit 1
printf '%s' "$KM_TEST_PAIRED" > "$f"
# what the real atvremote prints: the PIN prompt (no newline), then the credentials it also saved
printf 'Enter PIN on screen: '
echo "Pairing seems to have succeeded, yey!"
echo "You may now use these credentials: $KM_TEST_SECRET:$KM_TEST_SECRET"
EOF
chmod +x "$d/bin/ssh" "$d/bin/sudo" "$d/bin/chown" "$d/venv/bin/atvremote"

export KM_TEST_SECRET="$SECRET" KM_TEST_LOG="$d/log" KM_TEST_SRCHOME="$d/srchome" KM_TEST_PAIRED="$GOOD"
export KIDSMEDIA_HOST=kidsmedia@box.test KIDSMEDIA_SSH="$d/bin/ssh" KIDSMEDIA_ATV_CONF="$d/box/pyatv.conf"
export KIDSMEDIA_ATV_VENV="$d/venv" PATH="$d/bin:$PATH"

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then pass=$((pass + 1)); else fail=$((fail + 1)); echo "FAIL $1: got [$2] expected [$3]"; fi; }
mode() { stat -c %a "$1" 2>/dev/null || stat -f %Lp "$1"; }
run() { out=$("$T" "$@" 2>&1); rc=$?; echo "$out" >> "$d/all-output"; }
reset() { : > "$KM_TEST_LOG"; command rm -f "$d/box/pyatv.conf" "$d/box/pyatv.conf.new"; }

# --- copy-from: streams the source file into the box, mode 600, owner set, nothing printed ---
reset; printf '%s' "$GOOD" > "$d/srchome/.pyatv.conf"
run copy-from srchost
check "copy-from exit" "$rc" 0
check "copy-from installs the same bytes" "$(cat "$d/box/pyatv.conf")" "$GOOD"
check "copy-from mode" "$(mode "$d/box/pyatv.conf")" 600
check "copy-from leaves no .new" "$([ -e "$d/box/pyatv.conf.new" ] && echo yes || echo no)" no
check "copy-from sets the service owner" "$(grep -c 'chown kidsmediastate:kidsmediastate' "$KM_TEST_LOG")" 1
check "copy-from says where it went" "$(echo "$out" | grep -c 'installed .*mode 600')" 1

# --- copy-from: a file that is not a pairing file is refused and the old file stays ---
for bad in 'not json at all' '{"version":1}' '[]' '' '{"devices":"x"}'; do
  reset; printf '%s' "$OLD" > "$d/box/pyatv.conf"; printf '%s' "$bad" > "$d/srchome/.pyatv.conf"
  run copy-from srchost
  check "refused [$bad]" "$([ "$rc" -ne 0 ] && echo refused || echo accepted)" refused
  check "old file untouched after [$bad]" "$(cat "$d/box/pyatv.conf")" "$OLD"
done
# a missing source file (cat fails): same
reset; printf '%s' "$OLD" > "$d/box/pyatv.conf"; command rm -f "$d/srchome/.pyatv.conf"
run copy-from srchost
check "missing source refused" "$([ "$rc" -ne 0 ] && echo refused || echo accepted)" refused
check "old file untouched after a missing source" "$(cat "$d/box/pyatv.conf")" "$OLD"

# --- host name check: no option can ride in as a host ---
for bad in '-oProxyCommand=x' 'a b' 'a;b' '$(id)' ''; do
  reset; run copy-from "$bad"
  check "bad host [$bad] refused" "$([ "$rc" -ne 0 ] && echo refused || echo accepted)" refused
  check "bad host [$bad] never reaches ssh" "$(grep -c '^ssh' "$KM_TEST_LOG")" 0
done

# --- pair: runs atvremote on the box for one id, installs the result, never prints it ---
reset
run pair 7EB515824213
check "pair exit" "$rc" 0
check "pair installs what atvremote wrote" "$(cat "$d/box/pyatv.conf")" "$GOOD"
check "pair mode" "$(mode "$d/box/pyatv.conf")" 600
check "pair asks companion pairing for that id" "$(grep -c 'atvremote .*--id 7EB515824213 --protocol companion pair' "$KM_TEST_LOG")" 1
check "pair says it finished" "$(echo "$out" | grep -c 'paired 7EB515824213')" 1
check "pair still shows the PIN prompt and the success line" "$(echo "$out" | grep -c -e 'Enter PIN on screen:' -e 'Pairing seems to have succeeded')" 1
check "pair says the credentials were kept and does not show them" "$(echo "$out" | grep -c 'not shown')" 1
# pairing adds to what is there: atvremote saw the old pairings
reset; printf '%s' "$OLD" > "$d/box/pyatv.conf"
run pair 8A:43:EA:33:BE:68
check "pair preloads the existing file" "$(grep -c 'preloaded: .*old-marker' "$KM_TEST_LOG")" 1
# a failed pairing changes nothing
reset; printf '%s' "$OLD" > "$d/box/pyatv.conf"
KM_TEST_PAIR_FAIL=1 run pair 7EB515824213
check "failed pairing exit" "$([ "$rc" -ne 0 ] && echo failed || echo ok)" failed
check "failed pairing keeps the old file" "$(cat "$d/box/pyatv.conf")" "$OLD"
# a pairing that wrote garbage is not installed
reset; printf '%s' "$OLD" > "$d/box/pyatv.conf"
KM_TEST_PAIRED='garbage' run pair 7EB515824213
check "garbage pairing refused" "$([ "$rc" -ne 0 ] && echo refused || echo accepted)" refused
check "garbage pairing keeps the old file" "$(cat "$d/box/pyatv.conf")" "$OLD"
# bad ids never reach ssh
for bad in '-x' 'a b' 'abc' 'a;b' '../x' ''; do
  reset; run pair "$bad"
  check "bad id [$bad] refused" "$([ "$rc" -ne 0 ] && echo refused || echo accepted)" refused
  check "bad id [$bad] never reaches ssh" "$(grep -c '^ssh' "$KM_TEST_LOG")" 0
done

# --- usage ---
run
check "no subcommand is a usage error" "$rc" 2
run frobnicate
check "unknown subcommand is a usage error" "$rc" 2

# --- the secret never appears in anything the command printed ---
check "the fake secret is never printed" "$(grep -c "$SECRET" "$d/all-output")" 0
check "the scratch folder holds no stray copy of the pairing file" "$(grep -rl "$SECRET" "$d" 2>/dev/null | grep -v -e '/srchome/' -e '/box/' -e '/log$' -e '/ssh$' -e '/atvremote$' | wc -l | tr -d ' ')" 0

echo "atv-credentials: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
