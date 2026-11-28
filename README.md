# WAS-Wolf-AI-Setup

Personal Claude Code layer, synced between **dcs4** and **note5**. The repo *is* `~/.claude` (git in place, whitelist `.gitignore`).

## What is synced
- `CLAUDE.md` (global instructions)
- Own hooks: `session-tokens`, `rate-limit-guard`, `usage-check`, `usage-ledger`, `statusline-ratelimit`, `glyph-catalog.txt`, `prefix-cloud-message-timestamp`

## What is NOT synced (on purpose)
- GSD agents/skills/hooks -> installed per machine by the GSD installer (keep both PCs on the same GSD version)
- Plugins (e.g. ECC) -> installed per machine from the marketplace
- Auth and machine state: `.credentials.json`, `.claude.json`, `sessions/`, `projects/`, `usage/`, `*.state.json`
- Pending: `settings.json` and customized GSD agents, until GSD versions match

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
