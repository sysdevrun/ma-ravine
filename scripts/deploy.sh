#!/usr/bin/env bash
# Uploads the built site to the S3 bucket and invalidates CloudFront.
# Expects AWS credentials (the ma-ravine-sysdev-re-deploy role), SITE_BUCKET and DISTRIBUTION_ID in the environment.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${SITE_BUCKET:?}" "${DISTRIBUTION_ID:?}"
export AWS_REGION="${AWS_REGION:-eu-west-3}"

echo "== Site"
# Fingerprinted assets: cached forever. Everything else: revalidate.
aws s3 sync dist/assets "s3://${SITE_BUCKET}/assets" --delete --cache-control "public, max-age=31536000, immutable"
# Flow blocks: a day in the browser (a rebuild must reach everyone the next day).
aws s3 sync dist/flow "s3://${SITE_BUCKET}/flow" --delete --cache-control "public, max-age=86400" --only-show-errors
aws s3 sync dist "s3://${SITE_BUCKET}" --delete --exclude "assets/*" --exclude "flow/*" --cache-control "public, max-age=0, must-revalidate"

echo "== Invalidation"
aws cloudfront create-invalidation --distribution-id "$DISTRIBUTION_ID" --paths "/*" --output text --query Invalidation.Id
