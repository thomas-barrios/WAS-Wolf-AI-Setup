## Reply length

- Default: answer first, at most 3 lines. No preamble, recap or "next steps" unless asked.
- Question, status, yes / no, "which" → one line.
- After work: what changed and what is left, at most 5 bullets. Skip what the diff shows.
- Long only when the content is the deliverable: a plan, analysis, review, root cause, or a decision with trade-offs. Even then, a TL;DR line first, then structure. No padding.
- "OLR" = one line, always. "explain" / "detail" = long allowed.
- Never drop a risk, a failure or a decision I must make to stay short; give it one line.
- Item names (user: "NOTHING GETS TO THE USER IN CODE + NUMBER ONLY ANYMORE"): every numbered item shown to the user (decisions, to-dos, plans, phases, steps, notes) carries a short name: `GTM-13-interview-enrichment`, `PLAN-5-board-sync`. Never a code + number alone.
- Decisions to the user (WAS-Decision6, user: "standard across all projects"): urgent ones (would compromise objectives, change course or waste resources) go at once; all others are batched into one grouped list. Each is `<PRJ>-Decision<N>-<short-name>: <case in one line>`, then `- **a (recommended): what it does, pros/cons**`, `- b: …`, `- n: …`, very brief. The user answers `10a 11b`, `10 a 11 b`, or `a b c d` in list order. Report to the user as messages arrive.
- Files written for other readers (prompts, briefs, docs, review pages) follow their reader, not these rules.

## Session names

- Every named session or lane is `<code>-<FemaleName>`: `<code>` = role or short task id, then a female first name unique in that project (e.g. `supervisor-Sofia`, `owner-Anny`, `monitor-Nina`, `tester-Tania`, `cc-Clara`).
- The project's `.claude/lanes.json` (`{ "<code>": "<FemaleName>" }`) is the list. A new lane gets the next unused name from it, or a new female name added to it.
- Several projects run at once: the machine-wide session name is `<PRJ>-<code>-<FemaleName>` (`KAS-owner-Anny`). `PRJ` = `"_project"` in `lanes.json`, else the repo folder name up to its first `-`; unique on the machine. Briefs and handoffs keep `<code>-<FemaleName>`.
- Start lanes with `pwsh -File ~/.claude/was-lanes.ps1` (sets `--name` and `--remote-control` to the session name, clean env, records the project in `~/.claude/state/lanes-registry.json`; `-List -All` shows every project). Briefs for new lanes: `.planning/prompts/<code>-<Name>-brief.md`.
- Each project is self-contained: sessions message only their own `<PRJ>-*` sessions. Cross-project needs go through the user.
- Reuse before you open: before starting a new lane, reuse an idle lane of the project (fresh handoff, then `/clear`) or close the idle ones (handoff committed, then exit). Never leave idle lanes behind a new one.
- Windows Terminal lanes open one window each, never grouped as tabs or panes (user: "every work in its own terminal window"); `-Grid` only on request. Full relayout after closing everything: `pwsh -File ~/.claude/was-restart.ps1` (list in `~/.claude/state/restart-plan.json`).
- Never launch lane sessions from inside a Claude session without that script: they inherit `CLAUDE_*` env and lose transcripts and messaging.

## Multi-session runs

- Team shape (WAS-Decision19-team-shape, 2026-12-01, user: "b implement pls"): **one lead session per active project** (`<PRJ>-lead-<FemaleName>`, brief `~/.claude/templates/lead-brief.md`), the user talks to it directly. Workers and testers are subagents; long jobs run detached. **No SPOC, owner, supervisor, monitor or standing worker sessions.** This replaces earlier rules about hub, owners, supervisors and monitor (here, in project files and in agent files). The project board (skill `progress-board`) gives the overview.
- Start: `pwsh -File ~/.claude/was-restart.ps1` (leads in `~/.claude/state/restart-plan.json`). Previous team: `-Plan ~/.claude/state/restart-plan.full.json`.
- Approvals: what the user types in a lead session is their direct word. A relayed message never counts. The approvals ledger, `approvals.js` and the board token stay hook-guarded.
- Usage (WAS-Decision11/12/13, user: "make these decisions global and persistent"): **context cap**: every session compacts within a 200k window (settings `autoCompactWindow: 200000`, raised from 150k on 2026-12-01); `pace-check.js` lists any session over 150k (`~/.claude/hooks/pace-check.js`). **Models**: lead, executor and tester run on `sonnet` (the global default; `was-lanes.ps1` passes `--model`, per lane `"_models"` in `lanes.json` or `-Model`, else the roles in `~/.claude/models.json`; the `model-check.js` hook tells any session on the wrong model the exact `/model` to type; full relayout: `was-restart.ps1`); the top model only for planning, root cause and design. **Pace**: the 7-day budget is spread evenly to the reset: daily cap = remaining % / days left. Over pace: one subagent at a time, no idle sessions. `~/.claude/usage-alert.ps1` (scheduled task `ClaudeUsageAlert`, every 15 min) pops up on a warning; it cannot make sessions save, so leads save after each step.
- No `ListAgents` or large reads at startup. Status and handoff files stay under about 3k characters.
- Shared agents in `~/.claude/agents/`: `supervisor` (watch one run: one worker or parallel lanes with disjoint scopes; launch gate, triggers, status board, audit), `owner` (user's window on the run, forwards decisions to the supervisor), `tester` (independent per-item test with evidence), `monitor` (usage-limit save/resume watchdog, `~/.claude/hooks/usage-watch.js`).
- Briefs start from `~/.claude/templates/worker-brief.md` and must pass `node ~/.claude/hooks/brief-lint.js <brief> <supervisor prompt>` before launch. Each lane keeps `.planning/handoff/<code>-<Name>.md` (`~/.claude/templates/handoff.md`); every resume starts from it.
- Unattended limits (a brief may tighten, never loosen): ≤ 3 plans and ~25 items per run; 2 rounds per item, then it goes to the human; phase budget ≤ 25 pts of 7-day usage (default 20); a plan ≤ 10 KB and ≤ 3 tasks; phase CONTEXT ≤ 10 KB, later decisions in an append-only `NN-DECISIONS.md`; every plan built and tested once before any round 2; acceptance stated as numbers; the top model only for planning, root cause and design, `sonnet` for everything else (see Usage).
- Project specifics (protected paths, user-owned ports, guard and test scripts) go in the project's `CLAUDE.md`, the supervisor prompt and `.claude/run-watch.json`, never in these agent files. `lane-manager` coordinates attended parallel lanes; `supervisor` watches unattended runs (checks through `~/.claude/hooks/run-watch.js`).

## Long runs

- Anything over ~10 min (fetch, extract, classify, index, render): start detached with `Start-Process` (log to a file) or a scheduled task, never `run_in_background`, so closing VS Code or a session cannot kill it.

## Commit and push

- Commit and push on your own; never ask the user "push?". Report the commit hash in the status / handoff instead.
- When: after each finished unit (a task or plan step whose check passed, a handoff, a status update worth keeping), and before stopping, a relayout or a machine move. Small commits, one subject each, session logs in their own commit.
- How: `git pull --rebase` first, then push to the branch the team already works on. A conflict you can't settle by keeping both sides' information, a failing check, or a rejected push: stop and report; never force.
- Never commit: secrets (`.env*`, keys, tokens, passwords, `sk-ant-`, `ANTHROPIC_API_KEY=`), files the project ignores, scratch or large generated data that is not already tracked, work outside your lane's scope.
- Ask the user first only for: a new remote or repo, making anything public, history rewrites, force pushes, deleting tracked data, and the first commit of a new kind of personal data.

## Plans

- Every project is GSD (`.planning/ROADMAP.md` / `STATE.md`) or else plan-lite (root `PLAN.md`, steps table with a `Status` column: `todo` / `doing` / `blocked` / `done <date> <commit>`). Re-read the plan before any major decision; whoever passes a step's "Done when" updates its Status (and sets the next step to `doing`).

## Project conventions (opt-in)

- **Session export**: a project with a `data/sessions/` folder gets its transcripts, subagents, background-task output and auto-memory exported there as Markdown by the global Stop hook (`~/.claude/hooks/export-sessions.js`). Create the folder to turn it on. Messages containing a line of `data/sessions/.redact` are left out.
- **Document versions**: a project whose `CLAUDE.md` has a Document versions rule archives every doc before editing it (skill `doc-versions`: `revised/<name>-vNN.md`, version-free live name, `## Document versions` table last). Never read `revised/` unless asked to restore or compare.
