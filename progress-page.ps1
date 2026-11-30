# Projects Progress as ONE local HTML file, no server: hooks/progress-page.js writes ~/.claude/state/progress.html
# (data baked in; the open page reloads itself every 60 s). A scheduled task rewrites the file every few minutes.
#   pwsh -File ~/.claude/progress-page.ps1              write it now and open it
#   pwsh -File ~/.claude/progress-page.ps1 -Install     register task "WAS-Progress-Page" (every -Minutes, default 2, + at logon)
#   pwsh -File ~/.claude/progress-page.ps1 -Uninstall
param([switch]$Install, [switch]$Uninstall, [int]$Minutes = 2, [switch]$NoOpen)
$root = Join-Path $env:USERPROFILE '.claude'
$js = Join-Path $root 'hooks\progress-page.js'
$out = Join-Path $root 'state\progress.html'
$log = Join-Path $root 'state\progress-page.log'
$task = 'WAS-Progress-Page'

if ($Uninstall) { Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue; "removed $task"; return }
if (-not (Test-Path $js)) { Write-Error "$js not found (run was-sync)"; exit 1 }
$node = (Get-Command node -ErrorAction Stop).Source

if ($Install) {
    # conhost --headless: no console window flashes every run
    $cmd = "`"$node`" `"$js`" --every $Minutes >> `"$log`" 2>&1"
    $action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless cmd.exe /d /c `"$cmd`""
    $t1 = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes $Minutes)
    $t2 = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 3) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $task -Action $action -Trigger $t1, $t2 -Principal $principal -Settings $settings -Description "Rewrite $out (Projects Progress, single file) every $Minutes min" -Force | Out-Null
    Start-ScheduledTask -TaskName $task
    "installed $task (every $Minutes min) -> $out"
    if (-not $NoOpen) { Start-Sleep 5; Start-Process $out }
    return
}
& $node $js --every $Minutes
if (-not $NoOpen) { Start-Process $out }
