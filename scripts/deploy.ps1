# Deploys Graph Vader to your Cloudflare account (free plan is enough).
# Run:  powershell -ExecutionPolicy Bypass -File scripts\deploy.ps1
# What it does, in order (safe to re-run):
#   1. checks you are logged in to Cloudflare (opens the browser login if not)
#   2. creates the D1 database "graph-vader" once and writes its id into wrangler.toml
#   3. applies schema.sql to the remote database
#   4. creates a random URL_KEY secret once (kept encrypted for your Windows account in %USERPROFILE%\.graph-vader\key.dpapi)
#   5. deploys the worker and writes %USERPROFILE%\.graph-vader\config.json with its URL
#   6. offers to upload GEMINI_API_KEY from your environment (never printed)
# Secrets are never written to wrangler.toml or this folder.

param([switch]$ShowKey)
# 'Continue': Windows PowerShell 5.1 turns any stderr line from node into a terminating error under 'Stop'.
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$hubDir = Join-Path $env:USERPROFILE '.graph-vader'
New-Item -ItemType Directory -Force -Path $hubDir | Out-Null
$OutputEncoding = New-Object System.Text.UTF8Encoding $false   # stops PowerShell adding a BOM to piped secrets
# A PowerShell function does not pass its pipeline input on by itself: without $input the secret never reaches wrangler.
function Wrangler {
    $exe = Join-Path $root 'node_modules\wrangler\bin\wrangler.js'
    if ($MyInvocation.ExpectingInput) { $input | & node $exe @args } else { & node $exe @args }
}
Push-Location $root
try {
    Write-Host '1/6 Checking Cloudflare login...'
    Wrangler whoami *> $null
    if ($LASTEXITCODE -ne 0) {
        Write-Host '   Not logged in: a browser window opens for the Cloudflare login. Approve it, then come back here.'
        Wrangler login
        Wrangler whoami *> $null
        if ($LASTEXITCODE -ne 0) { throw 'Cloudflare login did not complete. Re-run this script.' }
    }
    Write-Host '   logged in'

    Write-Host '2/6 D1 database...'
    $toml = Get-Content -Raw (Join-Path $root 'wrangler.toml')
    if ($toml -match 'database_id = "REPLACE_WITH_YOUR_D1_ID"') {
        $list = (Wrangler d1 list --json 2>$null) -join ''
        $existing = $null
        try { $existing = ($list | ConvertFrom-Json) | Where-Object { $_.name -eq 'graph-vader' } | Select-Object -First 1 } catch {}
        if ($existing) { $id = $existing.uuid } else {
            $out = (Wrangler d1 create graph-vader 2>&1) -join "`n"
            $m = [regex]::Match($out, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
            if (-not $m.Success) { throw "Could not read the new database id from wrangler:`n$out" }
            $id = $m.Value
        }
        $toml = $toml -replace 'database_id = "REPLACE_WITH_YOUR_D1_ID"', ('database_id = "' + $id + '"')
        [System.IO.File]::WriteAllText((Join-Path $root 'wrangler.toml'), $toml, (New-Object System.Text.UTF8Encoding $false))
        Write-Host "   database id $id saved to wrangler.toml"
    } else { Write-Host '   already set' }

    Write-Host '3/6 Applying schema...'
    Wrangler d1 execute graph-vader --remote --file schema.sql --yes | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Applying schema.sql failed; nothing was deployed.' }

    Write-Host '4/6 Deploying worker...'
    $dep = (Wrangler deploy 2>&1) -join "`n"
    $u = [regex]::Match($dep, 'https://[a-z0-9.\-]+\.workers\.dev')
    if (-not $u.Success) { throw "Deploy finished but no workers.dev URL was found:`n$dep" }
    $url = $u.Value
    [System.IO.File]::WriteAllText((Join-Path $hubDir 'config.json'), ('{ "url": "' + $url + '" }'), (New-Object System.Text.UTF8Encoding $false))

    Write-Host '5/6 URL key...'
    $keyFile = Join-Path $hubDir 'key.dpapi'
    if (-not (Test-Path $keyFile)) {
        $bytes = New-Object byte[] 24; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $key = ([Convert]::ToBase64String($bytes) -replace '[+/=]', '').Substring(0, 30)
        $key | Wrangler secret put URL_KEY | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Uploading URL_KEY failed.' }
        ConvertTo-SecureString $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Path $keyFile
        Write-Host "   new key created and stored in $keyFile"
    } else {
        $key = [System.Net.NetworkCredential]::new('', ((Get-Content -Raw $keyFile).Trim() | ConvertTo-SecureString)).Password
        $key | Wrangler secret put URL_KEY | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Uploading URL_KEY failed.' }
        Write-Host '   reusing the saved key (uploaded)'
    }

    Write-Host '6/6 Optional secrets...'
    if ($env:GEMINI_API_KEY) {
        $ans = Read-Host 'Upload GEMINI_API_KEY from your environment to the worker (needed for approved Gemini jobs)? [Y/n]'
        if ($ans -ne 'n') { $env:GEMINI_API_KEY | Wrangler secret put GEMINI_API_KEY | Out-Null; if ($LASTEXITCODE -ne 0) { throw 'Uploading GEMINI_API_KEY failed.' }; Write-Host '   GEMINI_API_KEY uploaded (value not shown)' }
    } else { Write-Host '   GEMINI_API_KEY not in your environment; run scripts\set-secrets.ps1 later to add it.' }
    Write-Host '   Optional: scripts\set-secrets.ps1 -Canvas adds a Canvas token; WARDEN_GEMINI_KEY via npx wrangler secret put.'

    Write-Host ''
    Write-Host 'Done.'
    $shown = if ($ShowKey) { $key } else { $key.Substring(0, 4) + '...(hidden; copy it with scripts\copy-connector-url.ps1)' }
    Write-Host "Connector URL (paste into claude.ai, ChatGPT, Claude Code):  $url/mcp/$shown"
    Write-Host "Dashboard:                                                         $url/ui/$shown"
    Set-Content -Path (Join-Path $hubDir 'dashboard-url.txt') -Value "$url/ui/<URL_KEY>"
    Set-Content -Path (Join-Path $hubDir 'connector-url.txt') -Value "$url/mcp/<URL_KEY>"
    Write-Host "(Both are also saved in $hubDir\connector-url.txt. The key is not written there; copy the real URL with scripts\copy-connector-url.ps1)"
} finally { Pop-Location; $key = $null }
