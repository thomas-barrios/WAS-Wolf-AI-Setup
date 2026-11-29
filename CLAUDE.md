## Reply length

- Default: answer first, at most 3 lines. No preamble, recap or "next steps" unless asked.
- Question, status, yes / no, "which" → one line.
- After work: what changed and what is left, at most 5 bullets. Skip what the diff shows.
- Long only when the content is the deliverable: a plan, analysis, review, root cause, or a decision with trade-offs. Even then, a TL;DR line first, then structure. No padding.
- "OLR" = one line, always. "explain" / "detail" = long allowed.
- Never drop a risk, a failure or a decision I must make to stay short; give it one line.
- Files written for other readers (prompts, briefs, docs, review pages) follow their reader, not these rules.

## Session names

- Every named session or lane is `<code>-<FemaleName>`: `<code>` = role or short task id, then a female first name unique in that project (e.g. `supervisor-Sofia`, `owner-Anny`, `monitor-Nina`, `tester-Tania`, `cc-Clara`).
- The project's `.claude/lanes.json` (`{ "<code>": "<FemaleName>" }`) is the list. A new lane gets the next unused name from it, or a new female name added to it.
- Start lanes with `pwsh -File ~/.claude/was-lanes.ps1` (sets `--name` and `--remote-control` to the lane name, clean env). Briefs for new lanes: `.planning/prompts/<code>-<Name>-brief.md`.
- Never launch lane sessions from inside a Claude session without that script: they inherit `CLAUDE_*` env and lose transcripts and messaging.

## Multi-session runs

- Shared agents in `~/.claude/agents/`: `supervisor` (watch one run: one worker or parallel lanes with disjoint scopes; launch gate, triggers, status board, audit), `owner` (user's window on the run, forwards decisions to the supervisor), `tester` (independent per-item test with evidence), `monitor` (usage-limit save/resume watchdog, `~/.claude/hooks/usage-watch.js`).
- Briefs start from `~/.claude/templates/worker-brief.md` and must pass `node ~/.claude/hooks/brief-lint.js <brief> <supervisor prompt>` before launch. Each lane keeps `.planning/handoff/<code>-<Name>.md` (`~/.claude/templates/handoff.md`); every resume starts from it.
- Project specifics (protected paths, user-owned ports, guard and test scripts) go in the project's `CLAUDE.md` and the supervisor prompt, never in these agent files.

## Project conventions (opt-in)

- **Session export**: a project with a `data/sessions/` folder gets its transcripts, subagents, background-task output and auto-memory exported there as Markdown by the global Stop hook (`~/.claude/hooks/export-sessions.js`). Create the folder to turn it on. Messages containing a line of `data/sessions/.redact` are left out.
- **Document versions**: a project whose `CLAUDE.md` has a Document versions rule archives every doc before editing it (skill `doc-versions`: `revised/<name>-vNN.md`, version-free live name, `## Document versions` table last). Never read `revised/` unless asked to restore or compare.
