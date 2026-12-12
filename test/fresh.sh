#!/usr/bin/env bash
# Stops this project's local dev server, wipes the local DB, starts the server again and waits for it.
cd "$(dirname "$0")/.."
if command -v powershell >/dev/null 2>&1; then
  powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { (\$_.Name -eq 'node.exe' -and \$_.CommandLine -like '*wrangler*dev --local --port 8798*') -or (\$_.Name -eq 'workerd.exe' -and \$_.CommandLine -like '*graph-vader*') } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force }"
else
  pkill -f "wrangler.*dev --local --port 8798" 2>/dev/null || true
fi
bash test/reset-local.sh >/dev/null
(nohup bash test/dev.sh > "${TMPDIR:-/tmp}/graph-vader-dev.log" 2>&1 &)
curl -s -m 3 --retry 40 --retry-delay 1 --retry-connrefused --retry-all-errors http://localhost:8798/health >/dev/null && echo "fresh worker up"
