#!/usr/bin/env bash
# Post-deploy checks against the public base URL (CloudFront).
set -euo pipefail
BASE="${1:?base url}"
fail() { echo "FAIL: $*"; exit 1; }

# The invalidation may still be in flight right after the upload: compare with the build.
want=$(grep -oE '/assets/index-[^"]+\.js' dist/index.html | head -1)
for i in 1 2 3 4 5 6; do
  curl -s "$BASE/" | grep -qF "$want" && break
  [ "$i" = 6 ] && fail "index.html does not serve $want"
  sleep 10
done
curl -sf "$BASE$want" | grep -c 'tiles.sysdev.re' >/dev/null || fail "$want"
block=$(curl -sf "$BASE/flow/meta.json" | grep -oE '"[0-9]+-[0-9]+"' | tr -d '"' | sed -n 200p)
[ "$(curl -sf "$BASE/flow/$block.bin" | gunzip | wc -c)" = 196608 ] || fail "flow/$block.bin"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/nope")
[ "$code" = 404 ] || fail "/nope returned $code (expected 404)"
echo "smoke OK: $BASE"
