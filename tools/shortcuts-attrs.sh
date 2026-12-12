#!/usr/bin/env bash
# Read or change the seven Shortcut attributes of one named shortcut, in our own process
# through WorkflowKit (tools/shortcuts-attrs.m). No helper Shortcut, no window scripting.
#
#   tools/shortcuts-attrs.sh get <name>
#   tools/shortcuts-attrs.sh set <name> <attribute> <on|off>           dry run on a scratch copy
#   tools/shortcuts-attrs.sh set <name> <attribute> <on|off> --live    writes the live library
#
# Attributes (the app's own ids): showInShareSheet quickActions pinInMenuBar showOnWatch
# onScreenContent allowWhenLocked (settable); receivesInputFromSearch (read only).
#
# `get` and the dry-run `set` read a sqlite backup of the library and never write the live
# file. `--live` writes the live library, so it is limited to shortcuts whose name starts
# with "KidsMedia" (our helpers and throwaways). Evidence, mapping and unknowns:
# claudedocs/research/2026-12-12-shortcuts-attrs-direct/README.md
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
src="$here/shortcuts-attrs.m"
lib="${KM_SHORTCUTS_DB:-$HOME/Library/Shortcuts/Shortcuts.sqlite}"
# The real library is only ever opened read-only for a backup. A KM_SHORTCUTS_DB override is a
# scratch file (the offline test), which has no -shm file, so it opens normally.
ro="-readonly"
[ -n "${KM_SHORTCUTS_DB:-}" ] && ro=""

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 64; }
[ $# -ge 2 ] || usage
mode=$1; name=$2; shift 2
case "$mode" in get) [ $# -eq 0 ] || usage ;; set) [ $# -ge 2 ] || usage ;; *) usage ;; esac

attr=""; value=""; live=0
if [ "$mode" = set ]; then
  attr=$1; value=$2; shift 2
  while [ $# -gt 0 ]; do
    case "$1" in --live) live=1 ;; *) usage ;; esac
    shift
  done
fi

# Build once per source version.
sum=$(shasum -a 256 "$src" | cut -c1-12)
bin="${TMPDIR:-/tmp}/km-shortcuts-attrs-$sum"
if [ ! -x "$bin" ]; then
  clang -fobjc-arc -framework Foundation -o "$bin" "$src"
fi

scratch=$(mktemp -d "${TMPDIR:-/tmp}/km-attrs.XXXXXX")
trap 'command rm -rf "$scratch"' EXIT

if [ "$mode" = get ]; then
  sqlite3 $ro "$lib" ".backup '$scratch/Shortcuts.sqlite'"
  exec_out=$("$bin" get "$scratch/Shortcuts.sqlite" "$name")
  printf '%s\n' "$exec_out"
  exit 0
fi

if [ "$live" = 1 ]; then
  case "$name" in
    KidsMedia*) ;;
    *) echo "refusing --live: only shortcuts named KidsMedia* may be changed in the live library" >&2; exit 65 ;;
  esac
  # KM_ATTRS_NOTIFY=0 skips the distributed notification (the offline test points
  # KM_SHORTCUTS_DB at a scratch file and must not wake the real app).
  notify_flag="--notify"
  [ "${KM_ATTRS_NOTIFY:-1}" = 0 ] && notify_flag=""
  "$bin" set "$lib" "$name" "$attr" "$value" $notify_flag
else
  sqlite3 $ro "$lib" ".backup '$scratch/Shortcuts.sqlite'"
  "$bin" set "$scratch/Shortcuts.sqlite" "$name" "$attr" "$value"
  echo "(dry run on a scratch copy; the live library was not changed)" >&2
fi
