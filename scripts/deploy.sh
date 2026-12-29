#!/usr/bin/env bash
# deploy.sh <territory>: uploads its built site (dist/<territory>) to the S3 bucket and invalidates CloudFront.
# Expects AWS credentials (the ma-ravine-sysdev-re-deploy role), SITE_BUCKET and DISTRIBUTION_ID in the environment.
set -euo pipefail
cd "$(dirname "$0")/.."

dist="dist/${1:?territory}"
flow=$(jq -r '.flow.folder // "flow"' "territories/$1/site.json")
basins=$(jq -r 'if .basins then .basins.folder // "basins" else "" end' "territories/$1/site.json")
: "${SITE_BUCKET:?}" "${DISTRIBUTION_ID:?}"
export AWS_REGION="${AWS_REGION:-eu-west-3}"

echo "== Site"
# Fingerprinted assets: cached forever. Everything else: revalidate.
aws s3 sync "$dist/assets" "s3://${SITE_BUCKET}/assets" --delete --cache-control "public, max-age=31536000, immutable"
# Flow blocks: a day in the browser (a rebuild must reach everyone the next day). The folder of the previous data stays for the pages
# already open.
aws s3 sync "$dist/$flow" "s3://${SITE_BUCKET}/$flow" --delete --cache-control "public, max-age=86400" --only-show-errors
# Basins: the same. Their archives are read by ranges, which must all come from the same file: new ones need a new folder too.
[ -z "$basins" ] || aws s3 sync "$dist/$basins" "s3://${SITE_BUCKET}/$basins" --delete --cache-control "public, max-age=86400" --only-show-errors
aws s3 sync "$dist" "s3://${SITE_BUCKET}" --delete --exclude "assets/*" --exclude "flow/*" --exclude "flow-*/*" --exclude "basins/*" --exclude "basins-*/*" --cache-control "public, max-age=0, must-revalidate"

echo "== Invalidation"
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/*" --output text --query Invalidation.Id
