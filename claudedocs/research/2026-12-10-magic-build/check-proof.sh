#!/usr/bin/env bash
# @pocTriage: proves the behaviour of `node tools/build-magic.mjs --check` (issue #86): 0 on the committed state, 0 on an unchanged copy of cutout at another path,
# 1 on a changed input (a copy of cutout whose src/rate.ts has one more comment line), 1 on a changed output, 1 on an extra file, 1 on a missing output.
# Usage: bash claudedocs/research/2026-12-10-magic-build/check-proof.sh   (from the repo root; needs ../cutout with node_modules; touches only /tmp and restores web/vendor/magic/)
set -u
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
CUTOUT="$REPO/../cutout"
COPY="$(mktemp -d /tmp/cutout-copy.XXXXXX)"
cd "$REPO" || exit 2
MAGIC="$REPO/web/vendor/magic"
JS="$(ls "$MAGIC"/magic-*.js | head -1)"

show() { # label, expected exit, command...
  local label="$1" want="$2"; shift 2
  "$@" >/tmp/check-proof.out 2>&1; local got=$?
  printf '%-58s exit %s (want %s)  %s\n' "$label" "$got" "$want" "$([ "$got" = "$want" ] && echo PASS || echo FAIL)"
  sed 's/^/    /' /tmp/check-proof.out | head -4
  [ "$got" = "$want" ]
}
fails=0

# a copy of cutout: src is a real copy, everything else is a symlink to the original (the original is never written)
command cp -R "$CUTOUT/src" "$COPY/src"
for f in node_modules public package.json package-lock.json models.manifest.json tsconfig.json bin .git; do ln -s "$CUTOUT/$f" "$COPY/$f"; done

show "committed state"                                   0 node tools/build-magic.mjs --check || fails=$((fails+1))
show "unchanged copy of cutout at another path"          0 node tools/build-magic.mjs --check --cutout "$COPY" || fails=$((fails+1))
printf '// one more comment line, added by check-proof.sh\n' >> "$COPY/src/rate.ts"
show "copy with src/rate.ts changed (an input)"          1 node tools/build-magic.mjs --check --cutout "$COPY" || fails=$((fails+1))

cp "$JS" /tmp/magic-js.bak
printf ' ' >> "$JS"
show "magic-<hash8>.js changed on disk (an output)"      1 node tools/build-magic.mjs --check || fails=$((fails+1))
command cp /tmp/magic-js.bak "$JS"

touch "$MAGIC/stray.txt"
show "an extra file in web/vendor/magic/"                1 node tools/build-magic.mjs --check || fails=$((fails+1))
rm "$MAGIC/stray.txt"

W="$(ls "$MAGIC"/wasm-*/vision_wasm_internal.wasm | head -1)"
mv "$W" /tmp/wasm.bak
show "the wasm file missing"                             1 node tools/build-magic.mjs --check || fails=$((fails+1))
mv /tmp/wasm.bak "$W"

show "restored: committed state again"                   0 node tools/build-magic.mjs --check || fails=$((fails+1))
rm -rf "$COPY" /tmp/magic-js.bak
echo "failures: $fails"
exit "$fails"
