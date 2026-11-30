# Starts the live local Projects Progress page (hooks/progress-serve.js) detached, logged to
# ~/.claude/state/progress-serve.log. Safe to run twice: exits if the port already answers.
#   pwsh -File ~/.claude/progress-serve.ps1 [-Port 7788] [-Stop]
#   pwsh -File ~/.claude/progress-serve.ps1 -Install     task "WAS-Progress-Serve": start it at logon (answers need it)
#   pwsh -File ~/.claude/progress-serve.ps1 -Uninstall
param([int]$Port = 7788, [switch]$Stop, [switch]$Install, [switch]$Uninstall)
if ($Uninstall) { Unregister-ScheduledTask -TaskName 'WAS-Progress-Serve' -Confirm:$false -ErrorAction SilentlyContinue; 'removed WAS-Progress-Serve'; return }
if ($Install) {
    $pwsh = (Get-Process -Id $PID).Path
    $me = Join-Path (Join-Path $env:USERPROFILE '.claude') 'progress-serve.ps1'
    $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$pwsh`" -NoProfile -File `"$me`" -Port $Port"
    $trig = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
    Register-ScheduledTask -TaskName 'WAS-Progress-Serve' -Action $action -Trigger $trig -Principal $principal -Settings $settings -Description "Start the live Projects Progress page on http://127.0.0.1:$Port at logon" -Force | Out-Null
    "installed WAS-Progress-Serve (at logon)"
}
$root = Join-Path $env:USERPROFILE '.claude'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$js = @((Join-Path $here 'hooks\progress-serve.js'), (Join-Path $root 'hooks\progress-serve.js')) | Where-Object { Test-Path $_ } | Select-Object -First 1
$log = Join-Path $root 'state\progress-serve.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null

function Test-Up { try { (Invoke-WebRequest "http://127.0.0.1:$Port/health" -TimeoutSec 2 -UseBasicParsing).Content -eq 'ok' } catch { $false } }

if ($Stop) {
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'progress-serve\.js' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force; "stopped PID $($_.ProcessId)" }
    return
}
if (Test-Up) { "already running: http://127.0.0.1:$Port"; return }
if (-not $js) { Write-Error 'progress-serve.js not found'; exit 1 }
$p = Start-Process -FilePath node -ArgumentList @("`"$js`"", '--port', $Port) -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $log -RedirectStandardError "$log.err"
foreach ($i in 1..20) { if (Test-Up) { "running: http://127.0.0.1:$Port (PID $($p.Id), log $log)"; return }; Start-Sleep -Milliseconds 300 }
Write-Error "did not answer on port $Port; see $log.err"; exit 1
