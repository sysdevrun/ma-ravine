#!/usr/bin/env bash
# Builds the site of every territory into dist/<territory>.
set -euo pipefail
cd "$(dirname "$0")/.."
npx tsc --noEmit
rm -rf dist
for id in $(ls territories); do VITE_TERRITORY=$id npx vite build --outDir "dist/$id" --logLevel warn; done
du -sh dist/*
