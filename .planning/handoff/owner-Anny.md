# Handoff: WAS owner (owner-Anny)

Updated: 2026-12-01 (after relayout) · state: running
Now: relayout done; settings model sonnet, autoCompactWindow 150000, guard line 315 reads guard. Reported to SPOC; waiting. Check: GTM/ROI lanes not yet seen at 1st look; unnamed session was-wolf-ai-setup-20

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

## In progress: context cuts (WAS-Decision17..20, all option a)
Approvals spent: Ac1e627, Adc652c (user typed all four items in SPOC 18:27). No file changed yet. Report to SPOC when done (changes, hashes, what can't be done).
- 17-duplicate-claude-md: claudeMdExcludes "**/WAS-Wolf-AI-Setup/CLAUDE.md" in .claude/settings.json and hub/.claude/settings.json.
- 18-connectors: lanes only; ~/.claude/was-lanes.ps1 (launch line 226, env cleanup 290) and was-restart.ps1 (line 29). Candidates ENABLE_CLAUDEAI_MCP_SERVERS=false, --no-chrome.
- 19-plugins: desktop-commander@synced, design@synced, data@synced (claude 2.1.333, `claude plugin disable`; check synced ones stay off).
- 20-gsd: GSD repos: GTM-Strategy-Execution, MFW-My-Family-Wealth, SLF-Apex, WPC-Wolf-Pilot-Cinematics. Mechanism not chosen; avoid moving files that GSD updates rewrite.
- Verify with one haiku run per state: `claude -p ok --model haiku --output-format stream-json --verbose` (init lists mcp_servers, plugins, agents, skills; usage = startup tokens).

## Next step: user order (SPOC, approval A2bb9d3, not yet spent): "close all windows and i restart, assure no start overload at context in restart"
1. Apply WAS-Decision17..20 (above) before the restart.
2. was-restart.ps1: every session starts FRESH from its handoff, SPOC included (no resume), after SPOC-asst-Ada has written SPOC's handoff.
3. When all projects report handoffs committed: close session windows if safe (keep detached GPU/browser processes; never cut the GTM-17-credential-masking apply mid-write), else give SPOC the exact list or command.
4. Measure one fresh lane's startup context, before vs after (baseline 60-69k); say what could not be reduced.
5. Order (A387e47, unspent): "make actions to assure a light restart": short handoffs and briefs (hub/ too), no ListAgents or large reads at startup, context-slim on MEMORY.md and auto-loaded files; gated changes beyond 17..20 go to SPOC as one named decision list. Report each action with its saving and the fresh-session figure. SPOC handoffs: hub/.planning/handoff/ (9fe6a32).

## STOPPED by user order (A92080a, spent): "stop work close all sessions but you" (you = SPOC)
Replaces the restart sequence above (A2bb9d3, A387e47 unspent). WAS-Decision17..20 PENDING: approved, NOT applied; light-restart actions NOT done; was-restart.ps1 unchanged (it would still RESUME SPOC's old history). Now closing every session but SPOC, self last.
Closed all sessions but SPOC (self last). Left running: KAS GPU queue 18564/31136, Ollama 26208, GTM-6-deep-describe chain 30756, KAS browse.py. No reboot. GPU held until a restarted KAS-gpu-Gaia does the end steps.
