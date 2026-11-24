#!/usr/bin/env bash
# Publishes web/dist to workshop.salih.dev: the SalihDevWorkshop stack's private
# bucket, then a CloudFront invalidation. Build first (npm run wasm, npm run cli,
# npm run build). Pass the AWS profile as the first argument or set AWS_PROFILE.
#
#   scripts/publish.sh personal
set -euo pipefail

cd "$(dirname "$0")/.."
PROFILE="${1:-${AWS_PROFILE:-}}"
if [ -z "$PROFILE" ]; then
  echo "usage: scripts/publish.sh <aws-profile>" >&2
  exit 64
fi
REGION=us-east-1
STACK=SalihDevWorkshop

if [ ! -f dist/index.html ] || [ ! -f dist/cli/manifest.json ]; then
  echo "dist is missing or has no CLI bundle: run npm run wasm, npm run cli and npm run build first" >&2
  exit 1
fi

output() {
  aws cloudformation describe-stacks --profile "$PROFILE" --region "$REGION" \
    --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
BUCKET="$(output SiteBucketName)"
DISTRIBUTION="$(output DistributionId)"
echo "publishing dist to s3://$BUCKET (distribution $DISTRIBUTION) as $(aws sts get-caller-identity --profile "$PROFILE" --query Arn --output text)"

# Hashed assets never change under the same name, so they cache for a year.
aws s3 sync dist/assets "s3://$BUCKET/assets" --profile "$PROFILE" --region "$REGION" \
  --delete --cache-control "public, max-age=31536000, immutable"
# Everything else (the route pages, the CLI bundle, lab images) revalidates.
aws s3 sync dist "s3://$BUCKET" --profile "$PROFILE" --region "$REGION" \
  --delete --exclude "assets/*" --exclude "*.md" --cache-control "public, max-age=0, must-revalidate"
# The Markdown alternates for agents, with a type S3 cannot guess from the name.
aws s3 sync dist "s3://$BUCKET" --profile "$PROFILE" --region "$REGION" \
  --exclude "*" --include "*.md" --content-type "text/markdown; charset=utf-8" \
  --cache-control "public, max-age=0, must-revalidate"

aws cloudfront create-invalidation --profile "$PROFILE" --distribution-id "$DISTRIBUTION" \
  --paths "/*" --query "Invalidation.Id" --output text
echo "published: https://workshop.salih.dev/"
