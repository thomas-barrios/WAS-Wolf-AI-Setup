# Usage watchdog without a model (WAS-Decision19). Scheduled task ClaudeUsageAlert, every 15 min. Pops up when the level changes.
param([switch]$NoPopup)
$j = & node "$PSScriptRoot\hooks\pace-check.js" --json | ConvertFrom-Json
$u = & node -e "Promise.resolve(require(process.argv[1]).get()).then(x=>console.log(JSON.stringify(x)))" "$PSScriptRoot\hooks\usage-check.js" | ConvertFrom-Json
$level = "$($u.level)/$($j.pace.status)"
$f = "$PSScriptRoot\state\usage-alert.txt"
$last = if (Test-Path $f) { (Get-Content $f -Raw).Trim() } else { '' }
$msg = "5h $($u.h5.pct)% - 7d $($u.d7.pct)% - today $($j.pace.usedToday) of $($j.pace.allowed) pts ($level). Ask the leads to save and slow down."
if ($NoPopup) { $msg; return }
Set-Content $f $level
if ($level -ne 'ok/ok' -and $level -ne $last) { $null = (New-Object -ComObject WScript.Shell).Popup($msg, 600, 'Claude usage', 48) }
