#!/usr/bin/env bash
# Starts Graph Vader locally on :8798 with a throwaway URL key. A GEMINI_API_KEY in your environment (if any) is used, never printed.
cd "$(dirname "$0")/.."
URL_KEY=devkey-local-test-0001 CLOUDFLARE_INCLUDE_PROCESS_ENV=true node node_modules/wrangler/bin/wrangler.js dev --local --port 8798
