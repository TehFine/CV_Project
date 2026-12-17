#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
exec backend/node_modules/.bin/ts-node --project backend/tsconfig.json evaluation/scripts/benchmark.ts "$@"
