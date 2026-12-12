#!/usr/bin/env bash
# Wipes the local dev database and re-creates the schema. Stop `wrangler dev` first.
set -e
cd "$(dirname "$0")/.."
rm -rf .wrangler/state
node node_modules/wrangler/bin/wrangler.js d1 execute graph-vader --local --file schema.sql > /dev/null
echo "local DB reset"
