<#
Reopens the whole machine's team after a full close, every session on its role's model (WAS-Decision12; user: "close all
sessions, restart on correct models"). Run it from a plain terminal (not inside a Claude session) once every listed session is closed.

  pwsh -File ~/.claude/was-restart.ps1            # reopen everything in ~/.claude/state/restart-plan.json
  pwsh -File ~/.claude/was-restart.ps1 -DryRun    # show what would open

Plan file: { "hub": { "repo": "..." }, "projects": [ { "repo": "...", "lanes": ["owner", ...] } ] }
- The hub (SPOC) starts FRESH from hub/.planning/handoff/SPOC.md, named SPOC, on its model from ~/.claude/models.json.
- Project lanes start FRESH from .planning/prompts/<lane>-brief.md + .planning/handoff/<lane>.md (was-lanes -Fresh -Grid):
  small context, the right repo, the right name, and --model from lanes.json "_models" / models.json.
Lanes already running are skipped (was-lanes never gives a lane two clients).
#>
param([string]$Plan = (Join-Path $env:USERPROFILE '.claude\state\restart-plan.json'), [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$p = Get-Content $Plan -Raw | ConvertFrom-Json
$lanesPs = Join-Path $env:USERPROFILE '.claude\was-lanes.ps1'

# Hub first, so the owners can report as they come up.
if ($p.hub) {
    $hubName = 'SPOC'; try { $hubName = (Get-Content (Join-Path $env:USERPROFILE '.claude\state\hub.json') -Raw | ConvertFrom-Json).name } catch { }
    $model = & node (Join-Path $env:USERPROFILE '.claude\hooks\model-check.js') expect $hubName
    $live = @(Get-ChildItem (Join-Path $env:USERPROFILE '.claude\sessions') -Filter *.json -ErrorAction SilentlyContinue | ForEach-Object { try { Get-Content $_.FullName -Raw | ConvertFrom-Json } catch { } } |
        Where-Object { $_ -and $_.name -ieq $hubName -and (Get-Process -Id $_.pid -ErrorAction SilentlyContinue) })
    $ext = Get-ChildItem (Join-Path $env:USERPROFILE '.vscode\extensions') -Directory -Filter 'anthropic.claude-code-*' -ErrorAction SilentlyContinue |
        Sort-Object { [version](($_.Name -replace '^anthropic\.claude-code-', '') -replace '-.*$', '') } -Descending | Select-Object -First 1
    $claude = if ($ext -and (Test-Path "$($ext.FullName)\resources\native-binary\claude.exe")) { "$($ext.FullName)\resources\native-binary\claude.exe" } else { 'claude' }
    $start = @('Fresh start. Read hub/.planning/handoff/SPOC.md and follow it. No ListAgents and no large reads at startup.')   # light restart: never resume
    $wt = @('-w', $hubName, 'new-tab', '--title', $hubName, '--suppressApplicationTitle', '-d', $p.hub.repo, $claude) + $start + @('--name', $hubName, '--remote-control', $hubName, '--model', $model, '--no-chrome')
    if ($live) { "running: $hubName" }
    elseif ($DryRun) { 'wt.exe ' + ($wt -join ' ') }
    else {
        # Clean env, as in was-lanes: no inherited Claude identity, no API key billing.
        Get-ChildItem env: | Where-Object { $_.Name -match '^(CLAUDE|ANTHROPIC_API_KEY$|ANTHROPIC_AUTH_TOKEN$|NO_COLOR$|FORCE_COLOR$|GIT_TERMINAL_PROMPT$|GIT_EDITOR$|GIT_ASKPASS$|TERM$|SHELL$)' } | ForEach-Object { Remove-Item "env:$($_.Name)" }
        $env:ENABLE_CLAUDEAI_MCP_SERVERS = 'false'
        & wt.exe @wt; "opened $hubName on $model"
        Start-Sleep -Seconds 3
    }
}

foreach ($proj in $p.projects) {
    $a = @('-NoProfile', '-File', $lanesPs, '-Repo', $proj.repo, '-Only', ($proj.lanes -join ','), '-Fresh')
    if ($DryRun) { $a += '-DryRun' }
    "== $($proj.repo): $($proj.lanes -join ', ')"
    & pwsh @a
    if (-not $DryRun) { Start-Sleep -Seconds 2 }
}
