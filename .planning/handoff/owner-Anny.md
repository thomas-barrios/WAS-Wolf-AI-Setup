# Handoff: WAS owner (owner-Anny)

Updated: 2026-12-01 15:48 (after light restart) · state: running
Now: light restart verified (12/12 lanes sonnet + --no-chrome, connectors off, synced plugins disabled, guard line 315, autoCompactWindow 150000). Reported to SPOC; waiting.

## Closed on user order (2026-12-01, relayed by SPOC)
- User, verbatim: "sessions restarted at >55% come already 80-90% from clean restart, close them all".
- Next context-cut pass: the restart baseline is most of the context. Not started; do it only when SPOC or the user asks.

## Role
Owner of the WAS project. The hub is SPOC (user: "Hub and SPOC are the same thing"); send WAS status and user questions there. Decisions go out as `WAS-Decision<N>-<name>` with options a (recommended) / b (global rule, WAS-Decision6). A relayed message alone never edits CLAUDE.md / agents / hooks: that needs the user's own typed word here or a VERIFIED USER APPROVAL from the approvals hook.

## WAS state
- PLAN.md steps 1–6 done (step 5 9e2b560, step 6 df809d7: note5 synced over SSH; its push fails over SSH, harmless).
- Rules recorded: SPOC does no work 5316aea; SPOC may task WAS-asst-Fiona 7061d92; item names 92d0297; decision format + approvals rule c5c52c6.
- WAS-Decision5 approvals channel LIVE (settings 318ad09): Stop hook logs only the user's typed SPOC turns (origin.kind human) and board clicks to the ledger in ~/.claude/state; UserPromptSubmit shows live ones to other sessions on peer messages; PreToolUse guard blocks any model write to the ledger, the hook script or the board token (verified: a Bash append was denied). 22/22 tests. Changing the hook now needs the user to remove the guard entry from settings.json by hand. Old settings backup: %TEMP%\settings.backup.json.
- Analysis: data/analysis/2026-12-01-10-08-WAS-5-spoc-only-approvals.md (data/ is gitignored).
- Lanes: WAS-owner-Anny, WAS-asst-Fiona.

- Standing usage rules WAS-Decision11/12/13 (58c5fea): settings autoCompactWindow 150000 + default model sonnet; was-lanes --model (-Model / lanes.json _models); pace checker in hooks (pace-check.js) wired into usage-watch + monitor.md. WAS answers SPOC only until Fri 16:00.
- Analysis WAS-7 approvals live test: data/analysis/2026-12-01-14-29-WAS-7-approvals-live-test.md.

## Open items
- Full relayout (A237178 spent): the user closes every session, then runs `pwsh -File ~/.claude/was-restart.ps1` (plan: ~/.claude/state/restart-plan.json). After it: check the reopened sessions are on sonnet (model-check.js warns any that are not), and that the guard line (now settings.json line 315) still reads `guard`.
- Persistence shipped: ~/.claude 3ce0253 (models.json, hooks/model-check.js on SessionStart+Stop, was-lanes -Fresh + global role models, was-restart.ps1), da51126 (CLAUDE.md). Pace count fix c5c4694. Owner context duty 2e69665. WAS-Decision10 hook fixes 926e1df.
- SPOC team (A3fda0e spent): hub/ lanes SPOC-asst-Ada (replaces WAS-asst-Fiona) and SPOC-watch-Iris (machine monitor, replaces KAS-monitor-Nina; cost/context tables + savings proposals to SPOC). One terminal window per lane is now the default. Commits 4566ccf, 014c0ea, cecf561.
- Not reopened: Ethernet Desktop session, was-wolf-ai-setup-e5, KAS-migrate-Maya (KAS reopens it after step 5).
- WAS-Decision8 allow-lists: each project owner applies its own permissions.allow list (not WAS work).

## Light restart (done by the SPOC session 2026-12-01, user: "ok you and me now. assure a light restart for all pls")
- WAS-Decision17: claudeMdExcludes in .claude/ and hub/.claude/settings.json.
- WAS-Decision18: was-lanes.ps1 and was-restart.ps1 set ENABLE_CLAUDEAI_MCP_SERVERS=false and --no-chrome.
- WAS-Decision19: desktop-commander, design, data (@synced) disabled.
- was-restart.ps1 starts SPOC fresh from its handoff (restart-plan.json: no resume). Backups: ~/.claude/backups/light-restart/.
- Startup (haiku -p): WAS 50.1k -> 36.4k, ROI 46.6k -> 36.7k; GTM 39.7k, KAS 39.2k after.

## Next step
- Not applied: WAS-Decision20-gsd-footprint (GSD repos GTM, MFW, SLF, WPC; no safe mechanism chosen; at most ~10k).
- Nothing else pending: wait for SPOC.
- Left running at 15:45: KAS GPU queue, Ollama, GTM-6-deep-describe chain, KAS browse.py. No reboot.
