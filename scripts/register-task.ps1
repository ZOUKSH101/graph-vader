# Registers two Windows scheduled tasks for your account (no admin needed). Run once; re-running replaces them.
#   "Graph Vader brief"    at logon and daily 09:00; runs only when the laptop is on (StartWhenAvailable catches up)
#   "Graph Vader cluster"  daily 03:30 if the laptop is on; re-clusters the graph with graphify
# Run:     powershell -ExecutionPolicy Bypass -File "<repo>\scripts\register-task.ps1"
# Remove:  Unregister-ScheduledTask -TaskName 'Graph Vader brief','Graph Vader cluster' -Confirm:$false
# Note: the brief can include Claude usage limits if some other scheduled job records them with set_state (key "limits").
#       Without that, this task sends the brief without limits.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$node = (Get-Command node).Source
$runner = Join-Path $root 'scripts\runner.mjs'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$brief = New-ScheduledTaskAction -Execute $node -Argument "`"$runner`" brief" -WorkingDirectory $root
$cluster = New-ScheduledTaskAction -Execute $node -Argument "`"$runner`" cluster" -WorkingDirectory $root
$t1 = @((New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME), (New-ScheduledTaskTrigger -Daily -At 9:00am))
$t2 = New-ScheduledTaskTrigger -Daily -At 3:30am
Register-ScheduledTask -TaskName 'Graph Vader brief' -Action $brief -Trigger $t1 -Settings $settings -Description 'Daily Graph Vader brief (only notifies when something is new)' -Force | Out-Null
Register-ScheduledTask -TaskName 'Graph Vader cluster' -Action $cluster -Trigger $t2 -Settings $settings -Description 'Nightly graphify clustering for Graph Vader' -Force | Out-Null
Write-Host 'Registered: Graph Vader brief (logon + 09:00), Graph Vader cluster (03:30).'
