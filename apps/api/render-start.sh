#!/bin/sh
set -e
npm run db:migrate
node apps/api/dist/worker.js &
worker=$!
node apps/api/dist/main.js &
api=$!
trap 'kill "$worker" "$api" 2>/dev/null || true' EXIT
trap 'exit 0' TERM INT
# Restart the shared container if either process stops.
wait -n
exit 1
