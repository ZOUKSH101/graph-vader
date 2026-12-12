# Creates Start menu and desktop shortcuts for the optional Graph Vader desktop app (Windows only).
$app = Join-Path (Split-Path -Parent $PSScriptRoot) "app"
$targets = @(
  (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Graph Vader.lnk"),
  (Join-Path ([Environment]::GetFolderPath("Desktop")) "Graph Vader.lnk")
)
$sh = New-Object -ComObject WScript.Shell
foreach ($t in $targets) {
  $s = $sh.CreateShortcut($t)
  $s.TargetPath = "C:\Windows\System32\wscript.exe"
  $s.Arguments = "`"$app\Graph Vader.vbs`""
  $s.WorkingDirectory = $app
  $s.IconLocation = "$app\icon.ico,0"
  $s.Description = "Graph Vader: shared memory for Claude, ChatGPT and other AI assistants"
  $s.Save()
  Write-Host "Created $t"
}
Write-Host "Done. Pin it: Start menu > Graph Vader > right-click > Pin to taskbar."
