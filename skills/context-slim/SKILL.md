---
name: context-slim
description: Check and slim the files re-read every session or every GSD command (project CLAUDE.md, global CLAUDE.md, MEMORY.md, .planning/STATE.md, ROADMAP.md, plus any the project lists). Use when the user says bloated context / files reread every time / slim STATE or ROADMAP / context cost, or after a phase closes.
---

# Context slim

Goal: the always-read files stay under their limit. History moves to append-only archives; nothing is deleted. Run every command from the project root.

## 1. Measure (always first)

```
node ~/.claude/skills/context-slim/measure.js
```

Default files and limits: project `CLAUDE.md` 10 KB, global `CLAUDE.md` 4 KB, the project's `MEMORY.md` 4 KB, `.planning/STATE.md` 12 KB, `.planning/ROADMAP.md` 40 KB. A project adds or overrides files in `.claude/context-slim.json` (`{ "files": [["<path>", <bytes>]] }`), e.g. `DOMAIN-RULES.md`, `UNATTENDED-RULES.md`, `ARCHITECTURE.md`.

`OVER` = act. All `ok` = say so in one line and stop.

## 2. Slim (only the OVER files)

| File | Action |
|---|---|
| `.planning/STATE.md` | `node ~/.claude/skills/context-slim/slim-state.js`: keeps the 5 newest Decisions and Quick Tasks and moves Deferred Items, Pending Todos, Roadmap Evolution and the per-phase metrics (target under 100 lines), appending them to `STATE-archive.md`. |
| `.planning/ROADMAP.md` | `node ~/.claude/skills/context-slim/slim-roadmap.js`: phases marked `[x]` keep their heading plus their Goal, Depends on, Status and Plans lines. The full text is appended to `ROADMAP-archive.md`. Already-collapsed phases are skipped. |
| Project `CLAUDE.md` | Edit by hand. Move rules that only one workflow needs (unattended runs, release, a single agent) into that workflow's file (a `.planning/*-RULES.md`, an `ARCHITECTURE.md` section, the agent `.md`) and leave a one-line pointer that says the moved rules are still binding. Never drop a rule. Then grep `scripts/` and `.claude/agents/` for the old section name and add a pointer wherever they rely on it. Follows the project's Document versions rule if it has one (skill `doc-versions`). |
| `MEMORY.md` / memory files | Merge duplicates, delete wrong ones, one line per index entry. |
| Files from `.claude/context-slim.json`, global `CLAUDE.md` | Report only. The user decides what to cut. |

Never move the YAML frontmatter, Current Position, Session Continuity or open Phase Details.

## 3. Verify

```
T=$(find ~/.claude -name gsd-tools.cjs | head -1); node "$T" roadmap analyze | head -c 300; node "$T" state load | head -c 200
```

Both must return JSON. Re-run `measure.js`.

## 4. Commit

Commit only the files this skill touched (`git commit -m "..." -- <paths>`). If `ROADMAP.md` or `STATE.md` already had uncommitted user edits before the run (`git status` first), leave them unstaged and tell the user.

Reply: before → after bytes per file, at most 5 bullets.
