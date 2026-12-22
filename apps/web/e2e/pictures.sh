#!/usr/bin/env bash
# Compares the main screens with the pictures in e2e/__screens__, inside Playwright's container so
# every machine draws the same. Needs Docker and a web build (npm run build:web).
# Pass --update-snapshots to take the pictures again.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('@playwright/test/package.json').version")
exec docker run --rm --init --ipc=host --platform linux/amd64 --network none \
  --user "$(id -u):$(id -g)" --env HOME=/tmp --env CI \
  --volume "$PWD:/web" --workdir /web \
  "mcr.microsoft.com/playwright:v$version-noble" \
  node node_modules/@playwright/test/cli.js test --config playwright.pictures.config.ts "$@"
