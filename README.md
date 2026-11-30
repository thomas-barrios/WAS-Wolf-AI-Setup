# WAS-Wolf-AI-Setup

Personal Claude Code layer, synced between **dcs4** and **note5**. The repo *is* `~/.claude` (git in place, whitelist `.gitignore`).

## What is synced
- `CLAUDE.md` (global instructions)
- Own hooks: `session-tokens`, `rate-limit-guard`, `usage-check`, `usage-ledger`, `statusline-ratelimit`, `glyph-catalog.txt`, `prefix-cloud-message-timestamp`

- `settings.json`
- `vscode/`: VS Code user `settings.json`, `keybindings.json`, `snippets/` (was-sync exports local edits, imports after pull; old local kept as `*.was-bak`; first sync on a machine = repo wins)
- Customized GSD files: `agents/gsd-{planner,executor,verifier,code-fixer}.md` (`model: sonnet`; executor `effort: medium`) and `skills/gsd-quick/SKILL.md` (inline mode)
- **After a GSD update:** run `/gsd-update --reapply` before the next sync. Both PCs must stay on the same GSD version (now 1.20.1).
- Shared multi-session tooling: agents `supervisor`, `owner`, `tester`, `monitor`; skill `write-analysis`; `hooks/usage-watch.js`; `was-lanes.ps1` (lanes `<code>-<FemaleName>` from the project's `.claude/lanes.json`, run as `<PRJ>-<code>-<FemaleName>` so several projects coexist; registry `~/.claude/state/lanes-registry.json`, see CLAUDE.md § Session names; `-Relayout` moves a project's whole team (owner too, also from VS Code) into one terminal grid: owner, supervisor, workers, max 5 columns (10 = 2x5), since Windows Terminal cannot equalize panes)
- Launch gate and run state: `hooks/brief-lint.js` (refuses a brief without checkable done conditions, boundaries, scope, sizes, handoff path, or with open questions / loose limits), `templates/worker-brief.md`, `templates/handoff.md` (ideas from ECC `loop-design-check`, `team-agent-orchestration`, `autonomous-loops`)
- From dcs4 projects (SFL-Apex / GTM), shared so the per-project copies can go: `hooks/run-watch.js` (supervisor checks at no model cost; project guards in `.claude/run-watch.json`), `hooks/gsd-gantt.js` (run from the project root), skill `context-slim` (project extras in `.claude/context-slim.json`), agent `lane-manager` (replaces `gtm-lane-manager` / `sfl-lane-manager`)
- Central progress board: `progress-projects.json` (projects + board URL), `hooks/progress-snapshot.js` (repo state → 3 JSON files, no model cost), skill `progress-board` (`/loop 30m /progress-board` uploads them only when something changed; Dashboard tab + a tab per project); local view on this PC, no server: `progress-page.ps1 -Install` → task `WAS-Progress-Page` runs `hooks/progress-page.js` every 2 min and writes one self-contained file `~/.claude/state/progress.html` (v2 board, data baked in, page reloads every 60 s, no tokens); the old live server `progress-serve.ps1` (http://127.0.0.1:7788) still works but is optional
- `skills/was-init`: `/was-init` in a new repo installs the per-project tooling (session export, lanes, doc versions, run-watch, context-slim, CLAUDE.md section)
- Plans: every project is **GSD** (`.planning/ROADMAP.md` / `STATE.md`) or else **plan-lite** (root `PLAN.md`, steps table with a `Status` column: `todo` / `doing` / `blocked` / `done <date> <commit>`); `was-init` sets up plan-lite automatically when there is no GSD, and the progress board flags any project with neither as "no plan". WAS's own plan: `PLAN.md`
- Project conventions from dcs4 (GTM / SFL-Apex), opt-in per project: `hooks/export-sessions.js` (global Stop hook; runs only where `data/sessions/` exists and the project has no own `scripts/export-sessions.js`), skill `doc-versions` (`archive.js` = archive to `revised/` + next version row)

## What is NOT synced (on purpose)
- GSD agents/skills/hooks -> installed per machine by the GSD installer (keep both PCs on the same GSD version)
- Plugins -> installed per machine from the marketplace (ECC is not installed; useful ideas were folded into the files above)
- Auth and machine state: `.credentials.json`, `.claude.json`, `sessions/`, `projects/`, `usage/`, `*.state.json`
- GSD-managed files, except the 5 customized ones below

## Mechanism
- `was-sync.ps1`: commit local -> `pull --rebase` -> push. Conflict = abort + log, nothing overwritten.
- Task `WAS-Claude-Sync` (Task Scheduler): every hour + at logon (note5 :05, dcs4 :35). Install: `.\was-install-task.ps1 -OffsetMinutes <5|35>`
- Log: `~/.claude/was-sync.log` (not versioned)

## New machine
```powershell
cd $env:USERPROFILE\.claude
git init -b main; git remote add origin https://github.com/thomas-barrios/WAS-Wolf-AI-Setup.git
git config credential.helper "!gh auth git-credential"
git fetch origin; git checkout -f -B main origin/main; git branch -u origin/main
.\was-install-task.ps1 -OffsetMinutes <5|35>
```
