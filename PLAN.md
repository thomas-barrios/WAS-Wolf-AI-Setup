# WAS — plan (KISS)

Personal Claude Code layer (`~/.claude`), synced between dcs4 and note5. Plan-lite: the Status column below is what the progress board reads.

## Goal

Every project runs on the same shared tooling (lanes, supervised runs, session export, progress board), installed by one sync and one `/was-init`, with each project's progress visible in one place.

## Steps

| # | Step | Done when | Status |
| --- | --- | --- | --- |
| 1 | **Personal layer + sync.** Whitelisted `~/.claude` repo, `was-sync.ps1` hourly per machine, settings and customized GSD files. | Both PCs pull and push without conflicts | done 2026-11-28 ee1c627 |
| 2 | **Multi-session tooling.** Agents supervisor / owner / tester / monitor, launch gate (`brief-lint.js`), handoff and brief templates, session export, doc versions. | A supervised run launches from a brief that passes brief-lint | done 2026-11-28 9c21a54 |
| 3 | **Shared dcs4 tooling.** run-watch, gsd-gantt, context-slim, lane-manager; unattended limits in CLAUDE.md. | Per-project copies in GTM / SFL can be removed | done 2026-11-28 28cf3ae |
| 4 | **Project setup.** `was-init` skill; `was-lanes.ps1` with `<PRJ>-<code>-<Name>` sessions, grid panes, registry. | A new repo gets lanes, export and guards from one `/was-init` | done 2026-11-29 20a4b33 |
| 5 | **Progress board.** `progress-snapshot.js` + `progress-board` skill (artifact, 30 min) + `progress-serve.js` (live local); every project GSD or plan-lite. | All projects in `progress-projects.json` show a plan (GSD or PLAN.md Status) on the board, none flagged "no plan" | done 2026-12-01 b274771 |
| 6 | **Both PCs current.** Run `was-sync` on dcs4 and note5; start `progress-serve.ps1` where wanted. | `~/.claude/skills/progress-board` exists on both PCs | done 2026-12-01 9e2b560 |

## Rules

- Never commit secrets: the repo is a whitelist (`.gitignore`), add a path only on purpose.
- Shared files hold no project specifics; those go in each project's `CLAUDE.md`, supervisor prompt and `.claude/run-watch.json`.
- Whoever passes a step's "Done when" sets its Status to `done <YYYY-MM-DD> <commit>` and the next step to `doing`. Re-read this file before any major decision.
