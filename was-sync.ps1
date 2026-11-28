# WAS-Wolf-AI-Setup — bidirectional sync of ~/.claude (whitelisted files only).
# Order: commit local -> pull --rebase -> push. On conflict: abort, log, exit 1 (resolve by hand).
$root = Join-Path $env:USERPROFILE '.claude'
$log  = Join-Path $root 'was-sync.log'
function W($m) { "$(Get-Date -Format s) [$env:COMPUTERNAME] $m" | Out-File $log -Append -Encoding utf8 }
Set-Location $root

if ((Test-Path .git\rebase-merge) -or (Test-Path .git\rebase-apply)) { W 'rebase pendiente de una corrida anterior: resolver a mano'; exit 1 }

# VS Code user settings <-> vscode/ in the repo. State (not versioned) = hash of each file at the last sync on
# this machine. Local edit since then -> export to the repo before commit. After pull, repo differs from
# local -> import (old local kept as <file>.was-bak). No state yet for a file = repo wins on this machine.
$vsUser  = Join-Path $env:APPDATA 'Code\User'
$vsRepo  = Join-Path $root 'vscode'
$vsState = Join-Path $root 'vscode.state.json'
$vsFiles = @('settings.json', 'keybindings.json')
function Get-VsState { try { $h = @{}; (Get-Content $vsState -Raw -ErrorAction Stop | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $h[$_.Name] = $_.Value }; $h } catch { @{} } }
function Get-Hash($p) { if (Test-Path $p) { (Get-FileHash $p -Algorithm SHA256).Hash } else { $null } }
function Get-VsList { $l = @($vsFiles); foreach ($d in $vsUser, $vsRepo) { if (Test-Path "$d\snippets") { $l += Get-ChildItem "$d\snippets" -File | ForEach-Object { "snippets\$($_.Name)" } } }; $l | Sort-Object -Unique }
if (Test-Path $vsUser) {
    $st = Get-VsState
    foreach ($f in Get-VsList) {
        $u = Join-Path $vsUser $f; $r = Join-Path $vsRepo $f
        if ((Test-Path $u) -and $st.ContainsKey($f) -and (Get-Hash $u) -ne $st[$f]) {
            New-Item -ItemType Directory -Force (Split-Path $r) | Out-Null; Copy-Item $u $r -Force; W "vscode export $f"
        } elseif ((Test-Path $u) -and -not (Test-Path $r)) {
            New-Item -ItemType Directory -Force (Split-Path $r) | Out-Null; Copy-Item $u $r -Force; W "vscode export (new) $f"
        }
    }
}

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

if (Test-Path $vsUser) {
    $st = @{}
    foreach ($f in Get-VsList) {
        $u = Join-Path $vsUser $f; $r = Join-Path $vsRepo $f
        if (-not (Test-Path $r)) { continue }
        if ((Get-Hash $u) -ne (Get-Hash $r)) {
            New-Item -ItemType Directory -Force (Split-Path $u) | Out-Null
            if (Test-Path $u) { Copy-Item $u "$u.was-bak" -Force }
            Copy-Item $r $u -Force; W "vscode import $f"
        }
        $st[$f] = Get-Hash $r
    }
    $st | ConvertTo-Json | Set-Content $vsState -Encoding utf8
}

git push -q 2>&1 | ForEach-Object { W $_ }
if ($LASTEXITCODE -ne 0) { W 'push fallo'; exit 1 }
W 'ok'

# keep the log short
$lines = Get-Content $log -ErrorAction SilentlyContinue
if ($lines.Count -gt 500) { $lines | Select-Object -Last 300 | Set-Content $log -Encoding utf8 }
