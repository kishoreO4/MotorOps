$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $PSScriptRoot
$ScriptPath = Join-Path $PSScriptRoot 'start-motorops.ps1'
$TaskName = 'MotorOpsLocalServer'

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$ScriptPath`" -NoBrowser" `
  -WorkingDirectory $RootDir

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 0)

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description 'Keeps MotorOps water controller frontend (:5173) and backend (:4000) running locally.' `
  -Force | Out-Null

Write-Host "[MotorOps] Registered Windows logon task '$TaskName'."
