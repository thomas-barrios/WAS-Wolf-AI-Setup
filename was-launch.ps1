<#
Runs was-lanes.ps1 in the logged-in desktop session, so team windows open visibly on this PC even when the
request comes over SSH (an SSH session has no desktop). Used on DCS4 (production); Note5 is the interface.

  Install once (on the machine that runs the teams, as the logged-in user):
    pwsh -File ~/.claude/was-launch.ps1 -Install        # on-demand task "WAS-launch", interactive, no trigger
  Request a launch (e.g. from Note5:  ssh dcs4 "pwsh -File ~/.claude/was-launch.ps1 -Repo D:\Projects\X -Grid"):
    pwsh -File ~/.claude/was-launch.ps1 <was-lanes arguments>   # writes the request, runs the task, prints the log
  Remove:
    pwsh -File ~/.claude/was-launch.ps1 -Uninstall

The task only ever runs was-lanes.ps1 with the arguments of the last request (~/.claude/state/was-launch.json).
#>
param([switch]$Install, [switch]$Uninstall, [switch]$Run, [Parameter(ValueFromRemainingArguments)] $Rest)
$ErrorActionPreference = 'Stop'
$root  = Join-Path $env:USERPROFILE '.claude'
$req   = Join-Path $root 'state\was-launch.json'
$log   = Join-Path $root 'state\was-launch.log'
$lanes = Join-Path $root 'was-lanes.ps1'
$self  = Join-Path $root 'was-launch.ps1'
$task  = 'WAS-launch'
New-Item -ItemType Directory -Force (Split-Path $req) | Out-Null

if ($Install) {
    $pwsh = (Get-Command pwsh).Source
    $act  = New-ScheduledTaskAction -Execute $pwsh -Argument "-NoProfile -WindowStyle Hidden -File `"$self`" -Run"
    $prin = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    $set  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $task -Action $act -Principal $prin -Settings $set -Description 'Runs was-lanes.ps1 in the desktop session for requests made over SSH (was-launch.ps1).' -Force | Out-Null
    "installed task $task (on demand, interactive, runs only while $env:USERNAME is logged on)"; return
}
if ($Uninstall) { Unregister-ScheduledTask -TaskName $task -Confirm:$false; "removed task $task"; return }

if ($Run) {
    # inside the task: desktop session
    if (-not (Test-Path $req)) { "$(Get-Date -Format s) no request" | Out-File $log -Append; return }
    $a = @((Get-Content $req -Raw | ConvertFrom-Json).args)
    Remove-Item $req -Force
    "$(Get-Date -Format s) was-lanes $($a -join ' ')" | Out-File $log -Append
    & pwsh -NoProfile -File $lanes @a *>&1 | Out-File $log -Append
    "$(Get-Date -Format s) done" | Out-File $log -Append
    return
}

# request: from any shell, including SSH
if (-not (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue)) { throw "task $task not installed: run was-launch.ps1 -Install in the desktop session first" }
@{ args = @($Rest | ForEach-Object { "$_" }) } | ConvertTo-Json | Set-Content $req -Encoding utf8
$mark = (Get-Item $log -ErrorAction SilentlyContinue).Length
Start-ScheduledTask -TaskName $task
$until = (Get-Date).AddSeconds(120)
do { Start-Sleep -Seconds 2; $t = Get-Content $log -Raw -ErrorAction SilentlyContinue } while ((Get-Date) -lt $until -and -not ($t -and $t.Substring([Math]::Min([int64]$mark, $t.Length)) -match '\bdone\s*$'))
if ($t) { $t.Substring([Math]::Min([int64]$mark, $t.Length)) } else { 'no log yet' }
