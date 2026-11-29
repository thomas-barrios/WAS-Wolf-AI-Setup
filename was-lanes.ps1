<#
Opens a project's lanes in Windows Terminal, each resuming that lane's Claude session.
Lane names follow ~/.claude/CLAUDE.md § Session names: <code>-<FemaleName>.
Lanes already running (a claude.exe with --name <lane>, or with the lane's session id, e.g. in VS Code) are
skipped, so a lane never gets two clients.

  pwsh -File ~/.claude/was-lanes.ps1                       # all lanes of the project in the current dir, one tab each
  pwsh -File ~/.claude/was-lanes.ps1 -Repo D:\Projects\X   # another project
  pwsh -File ~/.claude/was-lanes.ps1 -Only bb,Diana        # some lanes (code, name or code-Name)
  pwsh -File ~/.claude/was-lanes.ps1 -Exclude board,sup    # leave lanes out (e.g. the ones that live in VS Code)
  pwsh -File ~/.claude/was-lanes.ps1 -Grid -Window lanes   # ONE window "lanes", lanes as evenly tiled panes
                                                           # (8 -> 4x2, 9 -> 3x3); if lanes already run there,
                                                           # the missing ones are added as panes
  pwsh -File ~/.claude/was-lanes.ps1 -List                 # print lane -> session id, open nothing
  pwsh -File ~/.claude/was-lanes.ps1 -DryRun               # print what would open and the wt.exe command

Lanes come from <repo>/.claude/lanes.json, an ordered object of code -> female first name:
  { "supervisor": "Sofia", "owner": "Anny", "monitor": "Nina", "tester": "Tania", "cc": "Clara" }
Session ids are looked up at run time: for each lane, the newest transcript whose tab title (customTitle)
equals the lane name. A lane with no transcript starts fresh from .planning/prompts/<lane>-brief.md if it
exists, else it is skipped and reported.
#>
param([string]$Repo = (Get-Location).Path, [string[]]$Only, [string[]]$Exclude, [switch]$Grid, [string]$Window = 'new',
      [switch]$List, [switch]$DryRun)

$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path $Repo).Path
$cfg = Join-Path $Repo '.claude\lanes.json'
if (-not (Test-Path $cfg)) { throw "no $cfg; create it as { ""<code>"": ""<FemaleName>"", ... }" }
$Lanes = [ordered]@{}
(Get-Content $cfg -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $Lanes[$_.Name] = $_.Value }
function Get-LaneLabel($code) { '{0}-{1}' -f $code, $Lanes[$code] }
function Resolve-Lanes($list) {
    $list -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object {
        $q = $_
        $code = $Lanes.Keys | Where-Object { $_ -eq $q -or $Lanes[$_] -eq $q -or (Get-LaneLabel $_) -eq $q } | Select-Object -First 1
        if ($code) { $code } else { Write-Warning "lane '$q': unknown, skipped" }
    }
}

# Transcript folder: the project path with ':', '\', '/', '.' turned into '-' (matched case-insensitively).
$slug = $Repo -replace '[:\\/\.]', '-'
$Transcripts = Get-ChildItem (Join-Path $env:USERPROFILE '.claude\projects') -Directory |
    Where-Object { $_.Name -ieq $slug } | Select-Object -First 1 -ExpandProperty FullName

# Same Claude Code build as the VS Code extension (the CLI on PATH can be older); fall back to PATH.
$ext = Get-ChildItem (Join-Path $env:USERPROFILE '.vscode\extensions') -Directory -Filter 'anthropic.claude-code-*' -ErrorAction SilentlyContinue |
    Sort-Object { [version](($_.Name -replace '^anthropic\.claude-code-', '') -replace '-.*$', '') } -Descending | Select-Object -First 1
$Claude = if ($ext -and (Test-Path "$($ext.FullName)\resources\native-binary\claude.exe")) { "$($ext.FullName)\resources\native-binary\claude.exe" } else { 'claude' }

$latest = @{}
if ($Transcripts) {
    Get-ChildItem $Transcripts -Filter *.jsonl | Sort-Object LastWriteTime -Descending | ForEach-Object {
        $m = Select-String -Path $_.FullName -Pattern '"customTitle":"([^"]+)"' -AllMatches | Select-Object -Last 1
        if ($m) {
            $t = $m.Matches[-1].Groups[1].Value
            if (-not $latest.ContainsKey($t)) { $latest[$t] = @{ Id = $_.BaseName; At = $_.LastWriteTime } }
        }
    }
}

$want = if ($Only) { Resolve-Lanes $Only } else { $Lanes.Keys }
if ($Exclude -and -not $Only) { $ex = @(Resolve-Lanes $Exclude); $want = $want | Where-Object { $ex -notcontains $_ } }
$running = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ForEach-Object CommandLine | Where-Object { $_ })

$panes = @()
foreach ($code in $want) {
    $lane = Get-LaneLabel $code
    # Before /rename the tab title is still the bare code; take whichever transcript is newer.
    $s = @($latest[$lane], $latest[$code]) | Where-Object { $_ } | Sort-Object { $_.At } -Descending | Select-Object -First 1
    $brief = ".planning/prompts/$lane-brief.md"
    if (-not $s -and -not (Test-Path (Join-Path $Repo $brief))) { Write-Warning "lane '$lane': no transcript with that tab title and no $brief, skipped"; continue }
    if ($List) { if ($s) { '{0,-20} {1}  last {2:yyyy-MM-dd HH:mm}' -f $lane, $s.Id, $s.At } else { '{0,-20} new, from {1}' -f $lane, $brief }; continue }
    if ($running | Where-Object { $_ -match "--name\s+$([regex]::Escape($lane))(\s|$)" -or ($s -and $_ -match [regex]::Escape($s.Id)) }) { "running: $lane"; continue }
    $handoff = ".planning/handoff/$lane.md"
    $first = if (Test-Path (Join-Path $Repo $handoff)) { "Read $brief and $handoff, then continue from the handoff's Next step." } else { "Read $brief and follow it. Then wait for the user." }
    $start = if ($s) { @('--resume', $s.Id) } else { @($first) }
    $panes += , (@('--title', $lane, '--suppressApplicationTitle', '-d', $Repo, $Claude) + $start + @('--name', $lane, '--remote-control', $lane))
}
if ($List) { return }
if (-not $panes.Count) { 'all lanes running'; return }

function Get-Frac($a, $b) { ([double]$a / $b).ToString('0.####', [Globalization.CultureInfo]::InvariantCulture) }
$args_ = @('-w', $Window)
$mode = 'tabs'
if ($Grid -and $Window -ne 'new' -and ($running | Where-Object { $_ -match '--name\s+\S+' -and $_ -notmatch 'stream-json' })) {
    # lanes already run in Windows Terminal: add the missing ones as panes to the named window
    $mode = 'added panes'
    for ($i = 0; $i -lt $panes.Count; $i++) { if ($i) { $args_ += ';' }; $args_ += @('split-pane') + $panes[$i] }
} elseif ($Grid) {
    # rows first (pane ids 0..R-1 are the row starters), then split each row into equal columns
    $mode = 'grid'
    $n = $panes.Count
    $nRows = [int][Math]::Max(1, [Math]::Ceiling([Math]::Sqrt($n / 2)))
    $nCols = [int][Math]::Ceiling($n / $nRows)
    $gridRows = [System.Collections.Generic.List[object]]::new()
    for ($ri = 0; $ri -lt $nRows; $ri++) {
        $rowPanes = [System.Collections.Generic.List[object]]::new()
        for ($i = $ri * $nCols; $i -lt [Math]::Min($n, ($ri + 1) * $nCols); $i++) { $rowPanes.Add($panes[$i]) }
        if ($rowPanes.Count) { $gridRows.Add($rowPanes) }
    }
    $nRows = $gridRows.Count
    $args_ += @('new-tab') + $gridRows[0][0]
    for ($ri = 1; $ri -lt $nRows; $ri++) { $args_ += @(';', 'split-pane', '-H', '-s', (Get-Frac ($nRows - $ri) ($nRows - $ri + 1))) + $gridRows[$ri][0] }
    for ($ri = 0; $ri -lt $nRows; $ri++) {
        $k = $gridRows[$ri].Count
        if ($k -lt 2) { continue }
        $args_ += @(';', 'focus-pane', '-t', "$ri")
        for ($j = 1; $j -lt $k; $j++) { $args_ += @(';', 'split-pane', '-V', '-s', (Get-Frac ($k - $j) ($k - $j + 1))) + $gridRows[$ri][$j] }
    }
} else {
    for ($i = 0; $i -lt $panes.Count; $i++) { if ($i) { $args_ += ';' }; $args_ += @('new-tab') + $panes[$i] }
}
$names = $panes | ForEach-Object { $_[1] }
if ($DryRun) { "would open $($panes.Count) ($mode) in window '$Window': $($names -join ', ')"; 'wt.exe ' + ($args_ -join ' '); return }
# Launched from inside a Claude session, lanes would inherit its identity (session id, messaging socket,
# child-session marker: no transcript saving, no messaging) and its tool-shell settings (NO_COLOR: no colors;
# GIT_TERMINAL_PROMPT=0, GIT_EDITOR, TERM, ...). Start them with a clean environment.
Get-ChildItem env: | Where-Object { $_.Name -match '^(CLAUDE|Claude Code$|NO_COLOR$|FORCE_COLOR$|GIT_TERMINAL_PROMPT$|GIT_EDITOR$|GIT_ASKPASS$|COREPACK_ENABLE_AUTO_PIN$|MSYSTEM$|TERM$|SHELL$)' } |
    ForEach-Object { Remove-Item "env:$($_.Name)" }
& wt.exe @args_
"opened $($panes.Count) $mode in window '$Window': $($names -join ', ')  (claude: $Claude)"
