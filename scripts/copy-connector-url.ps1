# Puts the full connector URL (with the secret key) on the clipboard without showing it.
# The key lives only in %USERPROFILE%\.graph-vader\key.dpapi, encrypted for this Windows account.
# Usage: powershell -File scripts\copy-connector-url.ps1 [-Dashboard]
param([switch]$Dashboard)
$dir = Join-Path $env:USERPROFILE '.graph-vader'
$url = ((Get-Content -Raw (Join-Path $dir 'config.json')) | ConvertFrom-Json).url.TrimEnd('/')
$sec = (Get-Content -Raw (Join-Path $dir 'key.dpapi')).Trim() | ConvertTo-SecureString
$key = [System.Net.NetworkCredential]::new('', $sec).Password
$path = if ($Dashboard) { 'ui' } else { 'mcp' }
Set-Clipboard -Value "$url/$path/$key"
$key = $null
Write-Host "Copied the $(if ($Dashboard) { 'dashboard' } else { 'connector' }) URL to the clipboard. Paste it, then copy something else over it."
