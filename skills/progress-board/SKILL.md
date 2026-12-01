---
name: progress-board
description: Refresh the central "Projects Progress" dashboard (one Artifact for every project in ~/.claude/progress-projects.json) from each repo's GSD state, roadmap, supervisor board and git. Use when the user says /progress-board, "refresh the progress board", "update projects progress", or to schedule it (/loop 30m /progress-board). Also covers adding a project to the board.
---

# Projects Progress board

One dashboard for all projects: https://claude.ai/artifact/D76DAR5kuqi1LQXR7Zcxvo (URL also in `~/.claude/progress-projects.json` → `board`).
It is a Data-type Artifact with three file datasets: `projects`, `phases`, `board` (supervisor lanes + run timeline + last 8 commits).
Tabs: Dashboard (all projects) and one tab per project, built from the data; adding a project needs no page change.
The page never changes on a refresh; only the three files do.

## Local view (this PC, no tokens, no server)

`pwsh -File ~/.claude/progress-page.ps1 -Install` registers task `WAS-Progress-Page`: every 2 min `hooks/progress-page.js` writes ONE self-contained file, `~/.claude/state/progress.html` (v2 board: needs, blockers, roadmap, project tabs; data baked in). Open it from disk; it reloads itself every 60 s. Without `-Install` it writes once and opens. `-Uninstall` removes the task.

Optional live server (old way, display-only like the file: no answer boxes, no messages, no POST endpoints): `pwsh -File ~/.claude/progress-serve.ps1` starts `hooks/progress-serve.js` detached (log `~/.claude/state/progress-serve.log`): http://127.0.0.1:7788, same tabs, read live through `collect()` of `progress-snapshot.js`, page polls every 5 s. `-Stop` stops it; running it twice is safe. The artifact below is the remote copy.

## Refresh the artifact (silent when nothing changed)

1. `node ~/.claude/hooks/progress-snapshot.js` → JSON `{changed, board, files, oldAssets, projects}`.
   - `changed: false` → stop. Reply one line: `Progress board unchanged.`
2. Upload each of the three `files` with its own `Artifact` publish call (`url` = `board`, `asset: true`, `file_path`; JSON files can't share a call). Send the three calls in one message. Note each result's 32-hex id.
3. `ArtifactData` `list` collection `datasets` (gives versions), then ONE `batch` with three `update` writes, each pinned with `if_version`:
   - `datasets/projects`, `datasets/phases`, `datasets/board`: `{source: {url: "/_blob/<its id>"}, updated: {at: "<ISO now with offset>", by: "progress-snapshot.js"}}`
4. `node ~/.claude/hooks/progress-snapshot.js --pushed <projectsId> <phasesId> <boardId>` (bare ids, not `/_blob/...`: Git Bash rewrites that path).
   Then delete each id in step 1's `oldAssets` with `Artifact` action `delete`, `url` = board, `path` = id (skip if empty).

Reply one line: the `projects` summary lines that say `needs you`, else `Progress board updated.`
Never touch `files/index.html`, `dash/*` or other datasets during a refresh.

## Schedule

In a long-lived session of the WAS project (e.g. `WAS-owner-<Name>`): `/loop 30m /progress-board`. A cron dies with its session; restart it after a resume.

## Add or remove a project

Edit `progress-projects.json` in the WAS repo (`{code, name, dir}`, `dir` under `root` or absolute), sync, then run a refresh. Codes match `lanes.json` `_project` / the `PRJ` prefix. Order in the file = order on the page.

What the script reads per repo (all optional; a repo with none of them shows git activity only):
- `.planning/STATE.md` frontmatter: milestone, current phase, status, `stopped_at`, `progress.completed_plans/total_plans` (→ %).
- `.planning/ROADMAP.md` `- [x] **Phase N: name**` lines (`~~…~~` or `(DEFERRED` = deferred, `999.x` = backlog) and `.planning/phases/<N>-*/` PLAN/SUMMARY counts and first/last commit times (→ timeline).
- `.planning/prompts/SUPERVISOR-STATUS.md`: header (run title, `updated …`), `State:`, `Last:`, `Budget:` lines, first item under `## Needs the user` (→ status `needs you`; items starting `Nothing`/`None` or `Owner:`/`Supervisor:` are ignored), the first table (lanes) and the table under `## Timeline` (run timeline, kept as text).
- `PLAN.md` (plan-lite, only when there is no GSD state): first table with a `Status` column (`todo` / `doing` / `blocked` / `done <date> <commit>`) → steps done of total, %, current step (first `doing`, else `blocked`, else `todo`) and its done-when; kind `plan`.
- git: branch, last commit, commits in 7 days, uncommitted files. Status: `active` ≤ 2 days since last commit, `quiet` ≤ 14, else `idle`.

## Changing the page

Only when the user asks for a change to how the board looks. Load the Data type's instructions by reading the artifact (`Artifact` action `read`, `url` = board), read `files/index.html` from its store, and follow those instructions. New columns go into `progress-snapshot.js` first.
