#!/usr/bin/env bash
set -euo pipefail
bash -n deploy/deploy-release.sh
# Test only: disposable certificates, no network, real customer data or server access.
test_dir=$(mktemp -d)
trap 'rm -rf -- "$test_dir"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
  -subj '/CN=flowbot-syntax.test' \
  -keyout "$test_dir/privkey.pem" -out "$test_dir/fullchain.pem" >/dev/null 2>&1
docker run --rm --network none --entrypoint nginx \
  -v "$PWD/deploy/nginx.conf:/etc/nginx/conf.d/default.conf:ro" \
  -v "$test_dir:/etc/letsencrypt/live/flowbot:ro" \
  nginx:stable-alpine -t
