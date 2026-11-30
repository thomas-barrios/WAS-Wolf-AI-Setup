---
name: was-init
description: Install the WAS per-project tooling in the current repo (session export, lanes, doc versions, run-watch guards, context-slim, project CLAUDE.md section). Use when the user says /was-init, "install WAS tooling", "set up this repo with WAS", or starts a new project repo.
---

# WAS init

Global WAS (agents, hooks, skills, `~/.claude/CLAUDE.md`) already applies to every repo. This skill turns on the opt-in, per-project parts. Run it from the repo root. Never overwrite an existing file: merge into it, or report it and skip.

## 1. Look first

- `git rev-parse --show-toplevel`, `git status -sb`, `ls -a`, `.gitignore`, any `CLAUDE.md`, `.claude/`, plan / README.
- Note: an auto-sync script (`*-sync.ps1`, a scheduled task) that commits and pushes; secret patterns in `.gitignore`; where data or corpus output lives; test folder; a `scripts/export-sessions.js` of its own (then the global export skips this repo).

## 2. Create (only what is missing)

| File | Content |
|---|---|
| `data/sessions/.redact` | Empty. Turns on session export (global Stop hook). If `.gitignore` ignores `data/`, add `!data/sessions/` or tell the user transcripts stay local. |
| `.claude/lanes.json` | `{ "_project": "<PRJ>", "supervisor": "Sofia", "owner": "Anny", "monitor": "Nina", "tester": "Tania", "cc": "Clara" }`. `<PRJ>`: short code unique on the machine (check `pwsh -File ~/.claude/was-lanes.ps1 -List -All`), default the repo folder name up to its first `-`. Names must be unique within the project; sessions run as `<PRJ>-<code>-<Name>`. |
| `.claude/run-watch.json` | `guards`: `changed` globs for secrets, media, DBs and data/output folders taken from this repo's `.gitignore`; `protected`: paths the plan says never to touch; `testPaths`: the repo's test folder. Format: header of `~/.claude/hooks/run-watch.js`. |
| `.claude/context-slim.json` | `{ "files": [["<plan or architecture doc>", <bytes>]] }` for every doc read each session besides CLAUDE.md / STATE / ROADMAP. Skip it if there is none. |
| `CLAUDE.md` section | Bullets below. Create the file if it is missing (title plus a one-line pointer to the plan). Keep it under 10 KB. |

`CLAUDE.md` bullets (adapt the paths, drop what does not apply):

```
*   **Document versions**: before editing any project doc, run the `doc-versions` skill (archive to `<folder>/revised/<name>-vNN.md`, version-free live name, `## Document versions` table last). Exempt: `data/sessions/`, code, logs<, GSD-managed .planning files>. Never read `revised/` unless asked to restore.
*   **Session export**: on (`data/sessions/`). <If auto-pushed: never paste tokens or cookies into a session; transcripts are committed and pushed by <sync script>.>
*   **Lanes**: `.claude/lanes.json`; start with `pwsh -File ~/.claude/was-lanes.ps1`. Briefs in `.planning/prompts/<code>-<Name>-brief.md` (from `~/.claude/templates/worker-brief.md`, must pass `node ~/.claude/hooks/brief-lint.js`), handoffs in `.planning/handoff/<code>-<Name>.md`.
*   **Supervised runs**: guards in `.claude/run-watch.json`. <Project hard rules: off-limits repos, GPU / port / paid-job limits.>
*   **Long runs** (> ~10 min): detached with `Start-Process`, log to <log folder>.
```

If the project's `CLAUDE.md` existed, it follows its own Document versions rule from now on: a new file gets the `## Document versions` table with a `v01` row; an existing one gets archived first (`doc-versions` skill).

Do not create `.planning/prompts/` or `.planning/handoff/` files; they come with the first lane brief.

### Plan (no question: every project is GSD or plan-lite)

- Repo has `.planning/ROADMAP.md` or `.planning/STATE.md` → **GSD**. Leave it; the progress board reads those files.
- Otherwise → **plan-lite**, automatically. A root `PLAN.md` (KISS) with a steps table that has a `Status` column. If `PLAN.md` exists, add the `Status` column to the table that tracks work (archive first under its Document versions rule); if not, create it from the template. The progress board (`progress-snapshot.js`, kind `plan`) reads the first table with a `Status` column; a project with neither shows a "no plan" flag.

```
## Steps

| # | Step | Done when | Status |
| --- | --- | --- | --- |
| 1 | **<Short name>.** <What to do.> | <Checkable condition> | todo |
```

  `Status` is `todo`, `doing`, `blocked` or `done <YYYY-MM-DD> <commit>`. Rows with an empty `#` are sub-rows, not steps. Optional: `NOTES.md` for findings (or the `write-analysis` skill), and a short `- [ ]` next-actions list under the current step for small items between runs. CLAUDE.md bullet:

```
*   **Plan**: `PLAN.md`. Re-read it before any major decision. Whoever passes a step's "Done when" sets its Status to `done <YYYY-MM-DD> <commit>` and the next step to `doing`.
```

Then add the project to `progress-projects.json` in the WAS repo (`{code, name, dir}`) so it shows on the progress board.

## 3. Check and report

- Every JSON file parses (`node -e "JSON.parse(require('fs').readFileSync(process.argv[1]))" <file>`).
- `git status -s` shows only the new files.
- Do not commit unless asked. Report, ≤ 5 bullets: files created or merged, what was skipped, and one line per risk (auto-push of transcripts, a `.gitignore` that hides `data/sessions/`, a project rule that conflicts with lanes or planning files).
