<#
Opens one Windows Terminal window with a named tab per lane, each resuming that lane's Claude session
in a project. Lane names follow ~/.claude/CLAUDE.md § Session names: <code>-<FemaleName>.
Close each lane's VS Code tab first so one session never has two clients.

  pwsh -File ~/.claude/was-lanes.ps1                       # all lanes of the project in the current dir
  pwsh -File ~/.claude/was-lanes.ps1 -Repo D:\Projects\X   # another project
  pwsh -File ~/.claude/was-lanes.ps1 -Only bb,Diana        # some lanes (code, name or code-Name)
  pwsh -File ~/.claude/was-lanes.ps1 -List                 # print lane -> session id, open nothing

Lanes come from <repo>/.claude/lanes.json, an ordered object of code -> female first name:
  { "supervisor": "Sofia", "owner": "Anny", "monitor": "Nina", "tester": "Tania", "cc": "Clara" }
Session ids are looked up at run time: for each lane, the newest transcript whose tab title (customTitle)
equals the lane name. A lane with no transcript starts fresh from .planning/prompts/<lane>-brief.md if it
exists, else it is skipped and reported.
#>
param([string]$Repo = (Get-Location).Path, [string[]]$Only, [switch]$List)

$Repo = (Resolve-Path $Repo).Path
$cfg = Join-Path $Repo '.claude\lanes.json'
if (-not (Test-Path $cfg)) { throw "no $cfg; create it as { ""<code>"": ""<FemaleName>"", ... }" }
$Lanes = [ordered]@{}
(Get-Content $cfg -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $Lanes[$_.Name] = $_.Value }
function Get-LaneLabel($code) { '{0}-{1}' -f $code, $Lanes[$code] }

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

$want = if ($Only) {
    $Only -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object {
        $q = $_
        $code = $Lanes.Keys | Where-Object { $_ -eq $q -or $Lanes[$_] -eq $q -or (Get-LaneLabel $_) -eq $q } | Select-Object -First 1
        if ($code) { $code } else { Write-Warning "lane '$q': unknown, skipped" }
    }
} else { $Lanes.Keys }

$args_ = @('-w', 'new')
$opened = @()
foreach ($code in $want) {
    $lane = Get-LaneLabel $code
    # Before /rename the tab title is still the bare code; take whichever transcript is newer.
    $s = @($latest[$lane], $latest[$code]) | Where-Object { $_ } | Sort-Object { $_.At } -Descending | Select-Object -First 1
    $brief = ".planning/prompts/$lane-brief.md"
    if (-not $s -and -not (Test-Path (Join-Path $Repo $brief))) { Write-Warning "lane '$lane': no transcript with that tab title and no $brief, skipped"; continue }
    if ($List) { if ($s) { '{0,-20} {1}  last {2:yyyy-MM-dd HH:mm}' -f $lane, $s.Id, $s.At } else { '{0,-20} new, from {1}' -f $lane, $brief }; continue }
    if ($opened.Count) { $args_ += ';' }
    $handoff = ".planning/handoff/$lane.md"
    $first = if (Test-Path (Join-Path $Repo $handoff)) { "Read $brief and $handoff, then continue from the handoff's Next step." } else { "Read $brief and follow it. Then wait for the user." }
    $start = if ($s) { @('--resume', $s.Id) } else { @($first) }
    $args_ += @('new-tab', '--title', $lane, '--suppressApplicationTitle', '-d', $Repo, $Claude) + $start + @('--name', $lane, '--remote-control', $lane)
    $opened += $lane
}
if ($List -or -not $opened.Count) { return }
# Launched from inside a Claude session, lanes would inherit its identity (session id, messaging socket,
# child-session marker): no transcript saving, no messaging. Start them with a clean environment.
Get-ChildItem env: | Where-Object { $_.Name -match '^(CLAUDE|Claude Code$)' } | ForEach-Object { Remove-Item "env:$($_.Name)" }
& wt.exe @args_
"opened $($opened.Count) tabs: $($opened -join ', ')  (claude: $Claude)"
