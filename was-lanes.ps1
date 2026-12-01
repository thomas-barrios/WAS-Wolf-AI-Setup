<#
Opens a project's lanes in Windows Terminal, each resuming that lane's Claude session.
Lane names follow ~/.claude/CLAUDE.md § Session names: <code>-<FemaleName>, unique within the project.
Several projects run at once, so the machine-wide session name (--name, --remote-control, tab title) is
<PRJ>-<code>-<FemaleName>, e.g. KAS-owner-Anny, ROI-owner-Anny: ListAgents / SendMessage / Remote Control
never mix up two projects' lanes. Briefs and handoffs keep the project-local <code>-<FemaleName>.
Lanes already running (a claude.exe with --name <PRJ>-<lane>, or with the lane's session id, e.g. in VS Code)
are skipped, so a lane never gets two clients.

  pwsh -File ~/.claude/was-lanes.ps1                       # all lanes of the project in the current dir, one window each
  pwsh -File ~/.claude/was-lanes.ps1 -Repo D:\Projects\X   # another project
  pwsh -File ~/.claude/was-lanes.ps1 -Only bb,Diana        # some lanes (code, name, code-Name or PRJ-code-Name)
  pwsh -File ~/.claude/was-lanes.ps1 -Exclude board,sup    # leave lanes out (e.g. the ones that live in VS Code)
  pwsh -File ~/.claude/was-lanes.ps1 -Grid                 # ONE window named <PRJ>-Team (-Window to override),
                                                           # lanes as evenly tiled panes (8 -> 4x2, 9 -> 3x3); if this
                                                           # project's lanes already run there, missing ones are added
  pwsh -File ~/.claude/was-lanes.ps1 -Relayout             # one terminal for the whole team, equal panes: close this
                                                           # project's running lanes, VS Code ones (owner) included,
                                                           # (all idle, else refuses; -Force cuts them off) and reopen
                                                           # them as an even -Grid, each resuming the same session.
                                                           # Run it from outside those lanes. -Exclude keeps lanes open;
                                                           # -Only = which lanes reopen (-Only owner,supervisor shrinks the team).
Grid order: owner, supervisor, then workers in lanes.json order; at most 5 columns, so a full team
(owner + supervisor + 8 workers) is 2 rows of 5.
  pwsh -File ~/.claude/was-lanes.ps1 -List                 # print lane -> session id, open nothing
  pwsh -File ~/.claude/was-lanes.ps1 -List -All            # every registered project: lanes, running or not, repo
  pwsh -File ~/.claude/was-lanes.ps1 -DryRun               # print what would open and the wt.exe command
  pwsh -File ~/.claude/was-lanes.ps1 -Fresh -Only owner     # start from brief + handoff instead of resuming the transcript
  pwsh -File ~/.claude/was-lanes.ps1 -Model opus -Only planner   # model for the lanes opened (default: "_models" in
                                                           # lanes.json, then ~/.claude/models.json roles, else sonnet;
                                                           # resuming a lane switches it too)

Lanes come from <repo>/.claude/lanes.json, an ordered object of code -> female first name:
  { "_project": "KAS", "supervisor": "Sofia", "owner": "Anny", "monitor": "Nina", "tester": "Tania", "cc": "Clara" }
Keys starting with "_" are settings, not lanes. "_project" (letters, digits) defaults to the repo folder name up
to its first '-' (KAS-Knowledge-Assimilation -> KAS). It must be unique on the machine.
Every run records the project in ~/.claude/state/lanes-registry.json ({ PRJ: { repo, lanes: { code: session name } } }):
owners read it (or -List -All) to find the other projects' owners. Cross-project messages go owner to owner only.
Session ids are looked up at run time: for each lane, the newest transcript whose tab title (customTitle)
equals the session name (or the older bare <code>-<Name> or <code>). A lane with no transcript starts fresh from
.planning/prompts/<lane>-brief.md if it exists, else it is skipped and reported.
#>
param([string]$Repo = (Get-Location).Path, [string[]]$Only, [string[]]$Exclude, [switch]$Grid, [string]$Window, [string]$Model,
      [switch]$List, [switch]$All, [switch]$DryRun, [switch]$Relayout, [switch]$Force, [switch]$Fresh)
$closing = @(); $restart = @()

$ErrorActionPreference = 'Stop'
$Registry = Join-Path $env:USERPROFILE '.claude\state\lanes-registry.json'
function Read-Registry { $r = [ordered]@{}; if (Test-Path $Registry) { try { (Get-Content $Registry -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $r[$_.Name] = $_.Value } } catch { Write-Warning "unreadable $Registry, rebuilt" } }; $r }
$running = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ForEach-Object CommandLine | Where-Object { $_ })
# Live sessions as Claude Code records them (~/.claude/sessions/<pid>.json: sessionId, cwd, name, also after a
# manual /rename or in VS Code). Only entries whose pid is still alive count.
$pids = @{}; Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $pids[$_.Id] = $true }
$live = @(Get-ChildItem (Join-Path $env:USERPROFILE '.claude\sessions') -Filter *.json -ErrorAction SilentlyContinue | ForEach-Object {
    try { Get-Content $_.FullName -Raw | ConvertFrom-Json } catch { }
} | Where-Object { $_ -and $_.pid -and $pids.ContainsKey([int]$_.pid) })
function Test-NameRunning($name) {
    [bool](($running | Where-Object { $_ -match "--name\s+`"?$([regex]::Escape($name))(`"|\s|$)" }) -or ($live | Where-Object { $_.name -ieq $name }))
}
function Test-IdRunning($id) { [bool](($running | Where-Object { $_ -match [regex]::Escape($id) }) -or ($live | Where-Object { $_.sessionId -eq $id })) }

if ($List -and $All) {
    $reg = Read-Registry
    if (-not $reg.Count) { "no projects in $Registry yet (run was-lanes in each project once)"; return }
    foreach ($p in $reg.Keys) {
        "$p  $($reg[$p].repo)"
        $reg[$p].lanes.PSObject.Properties | ForEach-Object { '  {0,-28} {1}' -f $_.Value, $(if (Test-NameRunning $_.Value) { 'running' } else { '-' }) }
    }
    return
}

$Repo = (Resolve-Path $Repo).Path
$cfg = Join-Path $Repo '.claude\lanes.json'
if (-not (Test-Path $cfg)) { throw "no $cfg; create it as { ""<code>"": ""<FemaleName>"", ... }" }
$Lanes = [ordered]@{}
$Models = @{}
$Prj = (Split-Path $Repo -Leaf) -replace '-.*$', ''
(Get-Content $cfg -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object {
    if ($_.Name -eq '_project') { $Prj = [string]$_.Value }
    elseif ($_.Name -eq '_models') { $_.Value.PSObject.Properties | ForEach-Object { $Models[$_.Name] = [string]$_.Value } }
    elseif ($_.Name -notlike '_*') { $Lanes[$_.Name] = $_.Value }
}
# Model per lane (WAS-Decision12-sonnet-for-run-roles): -Model wins, then "_models" in lanes.json, else sonnet.
# The top model only for planning, root cause and design lanes: "_models": { "planner": "opus" }.
# Then ~/.claude/models.json roles (one place for every project), then its default (sonnet).
$Global = try { Get-Content (Join-Path $env:USERPROFILE '.claude\models.json') -Raw | ConvertFrom-Json } catch { $null }
function Get-LaneModel([string]$code) {
    if ($Model) { return $Model }; if ($Models[$code]) { return $Models[$code] }
    $r = if ($Global -and $Global.roles) { $Global.roles.PSObject.Properties | Where-Object { $_.Name -ieq $code } | Select-Object -First 1 }
    if ($r) { [string]$r.Value } elseif ($Global -and $Global.default) { [string]$Global.default } else { 'sonnet' }
}
if ($Prj -notmatch '^[A-Za-z0-9]+$') { throw "project code '$Prj' must be letters and digits; set ""_project"" in $cfg" }
$dupe = $Lanes.Values | Group-Object | Where-Object Count -gt 1
if ($dupe) { throw "names used twice in ${cfg}: $($dupe.Name -join ', ')" }
$reg = Read-Registry
$clash = $reg.Keys | Where-Object { $_ -ieq $Prj -and $reg[$_].repo -and $reg[$_].repo -ne $Repo -and (Test-Path $reg[$_].repo) }
if ($clash) { throw "project code '$Prj' is already $($reg[$clash].repo); set a unique ""_project"" in $cfg" }
function Get-LaneLabel($code) { '{0}-{1}' -f $code, $Lanes[$code] }
function Get-SessionName($code) { '{0}-{1}' -f $Prj, (Get-LaneLabel $code) }
function Resolve-Lanes($list) {
    $list -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ } | ForEach-Object {
        $q = $_
        $code = $Lanes.Keys | Where-Object { $_ -eq $q -or $Lanes[$_] -eq $q -or (Get-LaneLabel $_) -eq $q -or (Get-SessionName $_) -eq $q } | Select-Object -First 1
        if ($code) { $code } else { Write-Warning "lane '$q': unknown, skipped" }
    }
}
if (-not $DryRun) {
    $laneMap = [ordered]@{}; foreach ($c in $Lanes.Keys) { $laneMap[$c] = Get-SessionName $c }
    foreach ($k in @($reg.Keys | Where-Object { $_ -ieq $Prj })) { $reg.Remove($k) }
    $reg[$Prj] = [ordered]@{ repo = $Repo; lanes = $laneMap; updated = (Get-Date -Format s) }
    New-Item -ItemType Directory -Force (Split-Path $Registry) | Out-Null
    $reg | ConvertTo-Json -Depth 5 | Set-Content $Registry -Encoding utf8
}
if (-not $Window) { $Window = if ($Grid) { "$Prj-Team" } else { 'new' } }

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

if ($Relayout) {
    # Windows Terminal cannot equalize or resize panes from outside, so: close this project's terminal lanes
    # and reopen them as an even grid. Each lane resumes its own transcript. VS Code lanes are not touched.
    # One window per lane is the default (user: "every work in its own terminal window"); -Grid still tiles on request.
    if (-not $PSBoundParameters.ContainsKey('Window')) { $Window = "$Prj-Team" }
    # The whole team moves into the grid, the owner too: lanes running in VS Code are closed there as well
    # (close their VS Code tab afterwards). The session running this script is never closed (checked below).
    # Closes: every running lane of the project except -Exclude. Reopens: -Only if given (running or not, so
    # "-Only owner,supervisor" shrinks the team to those two), else the lanes it closed.
    $keep = @(if ($Exclude) { Resolve-Lanes $Exclude })
    $term = @($live | Where-Object { $_.name } | Where-Object {
        $n = $_.name; $c = $Lanes.Keys | Where-Object { (Get-SessionName $_) -ieq $n } | Select-Object -First 1
        $c -and $keep -notcontains $c })
    if (-not $term.Count -and -not $Only) { "no $Prj lanes running; nothing to relayout"; return }
    $busy = @($term | Where-Object { $_.status -ne 'idle' })
    if ($busy.Count -and -not $Force) {
        # 'shell' = a background command started by that session; it dies with the session
        throw "not idle: $(($busy | ForEach-Object { "$($_.name) ($($_.status))" }) -join ', '). Wait, or -Force to cut them off."
    }
    $anc = @(); $p = $PID
    for ($i = 0; $i -lt 12 -and $p; $i++) { $anc += [int]$p; $p = (Get-CimInstance Win32_Process -Filter "ProcessId=$p" -ErrorAction SilentlyContinue).ParentProcessId }
    $self = $term | Where-Object { $anc -contains [int]$_.pid }
    if ($self) { throw "run -Relayout from outside the lanes: it would close $($self.name), which is running this script" }
    $want = if ($Only) { @(Resolve-Lanes $Only | Where-Object { $keep -notcontains $_ }) } else { @($Lanes.Keys | Where-Object { $c = $_; $term | Where-Object { $_.name -ieq (Get-SessionName $c) } }) }
    $restart = @($busy | ForEach-Object name)   # their background commands die with them: told to restart on reopen
    foreach ($t in $term) { if ($t.sessionId) { $latest[$t.name] = @{ Id = $t.sessionId; At = Get-Date } } }   # reopen exactly the session that was running
    if ($DryRun) {
        "would close: $(($term | ForEach-Object name) -join ', ')"
        $closing = @($term | ForEach-Object name)
    } else {
        $term | ForEach-Object { Stop-Process -Id ([int]$_.pid) -Force -ErrorAction SilentlyContinue }
        # wait until every closed lane is really gone (up to 30 s), or it would count as still running below
        $until = (Get-Date).AddSeconds(30)
        while ((Get-Date) -lt $until -and ($term | Where-Object { Get-Process -Id ([int]$_.pid) -ErrorAction SilentlyContinue })) { Start-Sleep -Milliseconds 500 }
        # Close the now-dead windows: a Windows Terminal window's title is its focused pane's title (the lane name)
        Add-Type -Namespace WasLanes -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
public delegate bool EnumProc(IntPtr h, IntPtr l);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
'@
        $names_ = @($term | ForEach-Object name)
        $hw = [System.Collections.Generic.List[IntPtr]]::new()
        [WasLanes.Win]::EnumWindows({ param($h, $l)
            $c = [Text.StringBuilder]::new(256); [void][WasLanes.Win]::GetClassName($h, $c, 256)
            if ($c.ToString() -eq 'CASCADIA_HOSTING_WINDOW_CLASS') {
                $t = [Text.StringBuilder]::new(256); [void][WasLanes.Win]::GetWindowText($h, $t, 256)
                $title = $t.ToString() -replace '^\W+', ''
                if ($names_ | Where-Object { $title -ieq $_ }) { $hw.Add($h) }
            }; $true }, [IntPtr]::Zero) | Out-Null
        foreach ($h in $hw) { [void][WasLanes.Win]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
        Start-Sleep -Seconds 2
        "closed: $($names_ -join ', ') ($($hw.Count) window(s))"
        $running = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" | ForEach-Object CommandLine | Where-Object { $_ })
        $pids = @{}; Get-Process -ErrorAction SilentlyContinue | ForEach-Object { $pids[$_.Id] = $true }
        $live = @($live | Where-Object { $pids.ContainsKey([int]$_.pid) })
    }
}

# Team order: owner, supervisor, then the workers in lanes.json order (grid reads left to right, top to bottom)
$want = @(@($want) | Sort-Object { switch ($_) { 'owner' { 0 } 'supervisor' { 1 } default { 2 } } }, { [array]::IndexOf(@($Lanes.Keys), $_) })
$panes = @()
foreach ($code in $want) {
    $lane = Get-LaneLabel $code          # project-local: briefs, handoffs
    $name = Get-SessionName $code        # machine-wide: --name, --remote-control, tab title
    # Older sessions carry the bare lane or code as tab title; take whichever transcript is newest.
    $s = @($latest[$name], $latest[$lane], $latest[$code]) | Where-Object { $_ } | Sort-Object { $_.At } -Descending | Select-Object -First 1
    if ($Fresh) { $s = $null }   # -Fresh: start from brief + handoff, never resume (small context, right repo)
    $brief = ".planning/prompts/$lane-brief.md"
    if (-not $s -and -not (Test-Path (Join-Path $Repo $brief))) { Write-Warning "lane '$name': no transcript with that tab title and no $brief, skipped"; continue }
    if ($List) { if ($s) { '{0,-28} {1}  last {2:yyyy-MM-dd HH:mm}' -f $name, $s.Id, $s.At } else { '{0,-28} new, from {1}' -f $name, $brief }; continue }
    $isClosing = $closing -contains $name   # -Relayout -DryRun: treat the lanes it would close as closed
    if (-not $isClosing -and ((Test-NameRunning $name) -or ($s -and (Test-IdRunning $s.Id)))) { "running: $name"; continue }
    $here = $live | Where-Object { $_.cwd -ieq $Repo -and ($_.name -ieq $lane -or $_.name -ieq $code -or $_.name -like "*-$code-*" -or $_.name -like "$code-*") } | Select-Object -First 1
    if ($here -and -not $isClosing) { "running: $name (as '$($here.name)', session $($here.sessionId))"; continue }
    if (Test-NameRunning $lane) { Write-Warning "a session named '$lane' (no project prefix) is running; if it is this project's, close it first or this lane gets two clients" }
    $handoff = ".planning/handoff/$lane.md"
    # No ";" in this prompt: wt.exe splits its command line on it (new-tab ; split-pane).
    $who = "You are session $name (lane $lane of project $Prj, $Repo). Message only this project's $Prj-* sessions, other projects only owner to owner. No ListAgents and no large reads at startup: read only the parts of large files you need."
    $first = if (Test-Path (Join-Path $Repo $handoff)) { "$who Read $brief and $handoff, then continue from the handoff's Next step." } else { "$who Read $brief and follow it. Then wait for the user." }
    $start = if ($s) { @('--resume', $s.Id) } else { @($first) }
    if ($s -and $restart -contains $name) {
        # No ";" here either (wt.exe). Sent as the resumed session's first prompt.
        $start += "was-lanes -Relayout just closed and reopened this session, which stopped the background commands you had running (watches, waits, monitors). Detached processes started outside this session were not affected. Check what is still running, restart only the watches you need per your brief and handoff, never start a second copy of a job that is still running, then continue."
    }
    $panes += , (@('--title', $name, '--suppressApplicationTitle', '-d', $Repo, $Claude) + $start + @('--name', $name, '--remote-control', $name, '--model', (Get-LaneModel $code), '--no-chrome'))
}
if ($List) { return }
if (-not $panes.Count) { 'all lanes running'; return }

# Workspace trust: a lane opened in a folder Claude Code has not been told to trust stops at the
# "Is this a project you trust?" screen, so nothing would start. This script never answers that check for you:
# it refuses to launch until the folder or a parent is trusted (key = the -d path, drive-letter case included).
$trustKey = $Repo -replace '\\', '/'
$trusted = $false
try {
    $cj = Get-Content (Join-Path $env:USERPROFILE '.claude.json') -Raw | ConvertFrom-Json -AsHashtable   # keys differ only by drive-letter case
    # the folder itself or any parent (trusting D:\Projects once covers every project in it)
    $cand = @(); $p = $trustKey
    while ($p) { $cand += $p; $up = $p -replace '/[^/]*$', ''; if ($up -eq $p -or $up -notmatch '/') { if ($up -match '^[A-Za-z]:$') { $cand += "$up/" }; break }; $p = $up }
    $trusted = [bool](@($cj.projects.Keys) | Where-Object { $key = $_; $cand | Where-Object { $key -ceq $_ } } | Where-Object { $cj.projects[$_].hasTrustDialogAccepted } | Select-Object -First 1)
} catch { }
if (-not $trusted -and -not $DryRun) {
    throw "Claude Code does not trust '$Repo' yet, so every lane would stop at the trust screen. Once, in a terminal: cd to it or a parent (e.g. D:\Projects); claude   -> answer 'Yes, I trust this folder', type /exit, then run was-lanes again."
}
if (-not $trusted) { Write-Warning "'$Repo' is not trusted yet: a real launch would refuse (see the message without -DryRun)" }

function Get-Frac($a, $b) { ([double]$a / $b).ToString('0.####', [Globalization.CultureInfo]::InvariantCulture) }
$args_ = @('-w', $Window)
$mode = 'tabs'
if ($Grid -and -not $Relayout -and $Window -ne 'new' -and ($running | Where-Object { $_ -match "--name\s+`"?$([regex]::Escape($Prj))-" -and $_ -notmatch 'stream-json' })) {
    # this project's lanes already run in Windows Terminal: add the missing ones as panes to the named window
    $mode = 'added panes'
    for ($i = 0; $i -lt $panes.Count; $i++) { if ($i) { $args_ += ';' }; $args_ += @('split-pane') + $panes[$i] }
} elseif ($Grid) {
    # rows first (pane ids 0..R-1 are the row starters), then split each row into equal columns
    $mode = 'grid'
    $n = $panes.Count
    # at most 5 columns: a full team (owner + supervisor + 8 workers = 10) is 2 rows of 5; 5 -> 1x5, 8 -> 2x4
    $nRows = [int][Math]::Max(1, [Math]::Ceiling($n / 5))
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
    # Default: every lane in its own Windows Terminal window, named after the session (user, typed in SPOC:
    # "dont group them anymore, every work in its own terminal window").
    $mode = 'windows'
    $calls = @($panes | ForEach-Object { , (@('-w', $_[1], 'new-tab') + $_) })
}
$names = $panes | ForEach-Object { $_[1] }
if ($DryRun -and $mode -eq 'windows') { "would open $($panes.Count) windows: $($names -join ', ')"; $calls | ForEach-Object { 'wt.exe ' + ($_ -join ' ') }; return }
if ($DryRun) { "would open $($panes.Count) ($mode) in window '$Window': $($names -join ', ')"; 'wt.exe ' + ($args_ -join ' '); return }
# Launched from inside a Claude session, lanes would inherit its identity (session id, messaging socket,
# child-session marker: no transcript saving, no messaging) and its tool-shell settings (NO_COLOR: no colors;
# GIT_TERMINAL_PROMPT=0, GIT_EDITOR, TERM, ...). Start them with a clean environment.
# Lanes use the claude.ai login: an inherited ANTHROPIC_API_KEY / AUTH_TOKEN would switch them to API billing.
Get-ChildItem env: | Where-Object { $_.Name -match '^(CLAUDE|ANTHROPIC_API_KEY$|ANTHROPIC_AUTH_TOKEN$|Claude Code$|NO_COLOR$|FORCE_COLOR$|GIT_TERMINAL_PROMPT$|GIT_EDITOR$|GIT_ASKPASS$|COREPACK_ENABLE_AUTO_PIN$|MSYSTEM$|TERM$|SHELL$)' } |
    ForEach-Object { Remove-Item "env:$($_.Name)" }
$env:ENABLE_CLAUDEAI_MCP_SERVERS = 'false'   # WAS-Decision18: no claude.ai connectors in lanes
if ($mode -eq 'windows') { foreach ($c in $calls) { & wt.exe @c; Start-Sleep -Milliseconds 800 }; "opened $($panes.Count) windows: $($names -join ', ')  (claude: $Claude)"; return }
& wt.exe @args_
"opened $($panes.Count) $mode in window '$Window': $($names -join ', ')  (claude: $Claude)"
