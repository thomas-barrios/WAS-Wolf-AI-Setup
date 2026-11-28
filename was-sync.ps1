# WAS-Wolf-AI-Setup — bidirectional sync of ~/.claude (whitelisted files only).
# Order: commit local -> pull --rebase -> push. On conflict: abort, log, exit 1 (resolve by hand).
$root = Join-Path $env:USERPROFILE '.claude'
$log  = Join-Path $root 'was-sync.log'
function W($m) { "$(Get-Date -Format s) [$env:COMPUTERNAME] $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $root

if ((Test-Path .git\rebase-merge) -or (Test-Path .git\rebase-apply)) { W 'rebase pendiente de una corrida anterior: resolver a mano'; exit 1 }

git add -A 2>&1 | Out-Null
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
    git commit -q -m "$env:COMPUTERNAME $(Get-Date -Format s)" 2>&1 | ForEach-Object { W $_ }
}

git pull --rebase -q 2>&1 | ForEach-Object { W $_ }
if ($LASTEXITCODE -ne 0) {
    git rebase --abort 2>&1 | Out-Null
    W 'CONFLICTO en pull --rebase: nada se sobrescribio; resolver a mano'
    exit 1
}

git push -q 2>&1 | ForEach-Object { W $_ }
if ($LASTEXITCODE -ne 0) { W 'push fallo'; exit 1 }
W 'ok'

# keep the log short
$lines = Get-Content $log -ErrorAction SilentlyContinue
if ($lines.Count -gt 500) { $lines | Select-Object -Last 300 | Set-Content $log -Encoding utf8 }
