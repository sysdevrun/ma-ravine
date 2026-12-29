#!/usr/bin/env bash
# smoke.sh <territory>: post-deploy checks of its public URL (CloudFront).
set -euo pipefail
cd "$(dirname "$0")/.."
id="${1:?territory}"
BASE=$(jq -r .site "territories/$id/site.json")
flow=$(jq -r '.flow.folder // "flow"' "territories/$id/site.json")
fail() { echo "FAIL: $*"; exit 1; }

# The invalidation may still be in flight right after the upload: compare with the build.
want=$(grep -oE '/assets/index-[^"]+\.js' dist/$id/index.html | head -1)
for i in 1 2 3 4 5 6; do
  curl -s "$BASE/" | grep -qF "$want" && break
  [ "$i" = 6 ] && fail "index.html does not serve $want"
  sleep 10
done
curl -sf "$BASE$want" | grep -c 'tiles.sysdev.re' >/dev/null || fail "$want"
read -r block bytes < <(curl -sf "$BASE/$flow/meta.json" | jq -r '"\(.blocks[(.blocks | length) / 2 | floor]) \(3 * .block * .block)"')
[ "$(curl -sf "$BASE/$flow/$block.bin" | gunzip | wc -c)" = "$bytes" ] || fail "$flow/$block.bin"
basins=$(jq -r 'if .basins then .basins.folder // "basins" else "" end' "territories/$id/site.json")
if [ -n "$basins" ]; then
  curl -sf "$BASE/$basins/table.json" | jq -e '.bassins | length > 0' >/dev/null || fail "$basins/table.json"
  for archive in bassins sous-bassins; do
    code=$(curl -s -o /dev/null -w '%{http_code}' -r 0-126 "$BASE/$basins/$archive.pmtiles")
    [ "$code" = 206 ] || fail "$basins/$archive.pmtiles returned $code (expected 206)"
  done
fi
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/nope")
[ "$code" = 404 ] || fail "/nope returned $code (expected 404)"
terrain=$(jq -r .terrain "territories/$id/site.json")
curl -sf -o /dev/null -r 0-126 "https://tiles.sysdev.re/terrain/$terrain.pmtiles" || fail "terrain $terrain"
echo "smoke OK: $BASE"
