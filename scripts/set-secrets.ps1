# Adds or rotates hub secrets without printing them.
# Run:  powershell -ExecutionPolicy Bypass -File "<repo>\scripts\set-secrets.ps1"
#   -Gemini   upload GEMINI_API_KEY (from your environment, or typed at a hidden prompt)
#   -Canvas   upload CANVAS_TOKEN (typed at a hidden prompt)
#   -RotateKey  make a new URL_KEY (old connector URLs stop working; re-paste the new one everywhere)
param([switch]$Gemini, [switch]$Canvas, [switch]$RotateKey)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$hubDir = Join-Path $env:USERPROFILE '.graph-vader'
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
# A PowerShell function does not pass its pipeline input on by itself: without $input the secret never reaches wrangler.
function Wrangler {
    $exe = Join-Path $root 'node_modules\wrangler\bin\wrangler.js'
    if ($MyInvocation.ExpectingInput) { $input | & node $exe @args } else { & node $exe @args }
}
function Plain($secure) { [System.Net.NetworkCredential]::new('', $secure).Password }
if (-not ($Gemini -or $Canvas -or $RotateKey)) { Write-Host 'Pick at least one: -Gemini, -Canvas, -RotateKey'; exit 1 }
Push-Location $root
try {
    if ($Gemini) {
        $v = $env:GEMINI_API_KEY
        if (-not $v) { $v = Plain (Read-Host 'Gemini API key (hidden)' -AsSecureString) }
        if ($v.Length -lt 20) { throw 'That does not look like a Gemini key. Nothing uploaded.' }
        $v | Wrangler secret put GEMINI_API_KEY | Out-Null; $v = $null
        if ($LASTEXITCODE -ne 0) { throw 'Uploading GEMINI_API_KEY failed.' }
        Write-Host 'GEMINI_API_KEY uploaded.'
    }
    if ($Canvas) {
        $s = Read-Host 'Canvas token (hidden)' -AsSecureString
        $v = Plain $s; $v | Wrangler secret put CANVAS_TOKEN | Out-Null; $v = $null
        if ($LASTEXITCODE -ne 0) { throw 'Uploading CANVAS_TOKEN failed.' }
        Write-Host 'CANVAS_TOKEN uploaded.'
    }
    if ($RotateKey) {
        $bytes = New-Object byte[] 24; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $key = ([Convert]::ToBase64String($bytes) -replace '[+/=]', '').Substring(0, 30)
        $key | Wrangler secret put URL_KEY | Out-Null
        # Stop here if it failed: saving a key the server doesn't have would lock this PC out.
        if ($LASTEXITCODE -ne 0) { throw 'Uploading URL_KEY failed. The old key still works; nothing was changed.' }
        New-Item -ItemType Directory -Force -Path $hubDir | Out-Null
        ConvertTo-SecureString $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Path (Join-Path $hubDir 'key.dpapi')
        $url = (Get-Content -Raw (Join-Path $hubDir 'config.json') | ConvertFrom-Json).url
        Set-Content -Path (Join-Path $hubDir 'connector-url.txt') -Value "$url/mcp/<URL_KEY>"
        Write-Host "New key saved (encrypted). Copy the connector URL with scripts\copy-connector-url.ps1 and re-paste it in every connector."
        $key = $null
    }
} finally { Pop-Location }
