# Registers the "WAS-Claude-Sync" scheduled task for the current user:
# every 2 hours + at logon. Runs only while the user is logged on (no stored password).
$script = Join-Path $env:USERPROFILE '.claude\was-sync.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$t1 = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 2)
$t2 = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'WAS-Claude-Sync' -Action $action -Trigger $t1,$t2 -Principal $principal -Settings $settings -Description 'Sync ~/.claude with github.com/thomas-barrios/WAS-Wolf-AI-Setup' -Force | Out-Null
Get-ScheduledTask -TaskName 'WAS-Claude-Sync' | Select-Object TaskName, State
