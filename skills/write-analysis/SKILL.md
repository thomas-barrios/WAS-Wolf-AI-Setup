---
name: write-analysis
description: Write an analysis write-up (findings, estimates, investigations, data reviews, root causes) under the project's analysis folder, then scan prior analyses for claims the new findings contradict and offer to revise them. Use when the user says analyse / write up the findings / analysis like the others, or a session ends with findings worth keeping.
argument-hint: "[topic]"
---

Arguments: $ARGUMENTS. Be terse in chat; findings go in the file.

Docs-only: no GSD task. Commit only when asked, staging just the analysis files (and `revised/` archives).
Scripts go in the session scratchpad (not the repo).

Folder: `data/analysis/` by default; if the project's CLAUDE.md names another analysis folder, use that. If the
project has its own, more specific analysis skill (e.g. a domain session-review skill), and the request fits it,
use that one instead.
Never read, grep, glob or cite any `revised/` folder unless the user asks to restore or compare.

Sources: what the user names, plus project docs (`CLAUDE.md`, `.planning/`, manifests). Earlier write-ups:
`ls <folder>/*.md`; read the last one on the same topic to continue its tables and trends.

## 1. Write-up file

`<folder>/YYYY-MM-DD-HH-MM-<topic>.md` (HH-MM = local creation time from `Get-Date`, so names sort; no version in the
name unless the project's CLAUDE.md asks for a `-vNN` suffix). Shape:

1. `# <Topic>: <one-line result>`
2. Byline: `YYYY-MM-DD · by Claude · sources: <what the numbers rest on>`, and a link to the earlier write-up on the
   same topic.
3. `> **Conclusion:**` the result in one or two sentences, each claim with its number.
4. `## Headline`: 3–8 bold-led bullets, each with its number and the count it rests on.
5. Tables of the evidence.
6. `## Method` and `## Caveats` (what is not supported, too few data points, assumptions).
7. `## Sources`.
8. `## Document versions`, last section: version, date and local time, by, what changed. `v01` = creation.

Style: plain short sentences; never a value without the count or source it rests on; say when a claim is not
supported. Do not overturn a pooled result on one data point.

## 2. Editing an existing write-up

Before any edit, copy it unchanged to `<folder>/revised/<name>-vNN.md` (NN = its current version, two digits; never
overwrite an archive). Then edit the live file and add a version row on top of `## Document versions`; never edit
older rows. Never edit or delete a file in `revised/`.

## 3. Revise prior analyses

Scan every `<folder>/*.md` (never `revised/`): read only the first ~10 lines (the `> **Conclusion:**` or opening
result). Read a file in full only when its claims touch the new findings. A candidate is a stated number or
conclusion the new data contradicts; wording gaps do not count.

List candidates in chat (file, claim, old value, new value, count it rests on) and ask which to revise
(AskUserQuestion, multiSelect). Edit nothing without a yes. A revision archives first (§2), keeps the original
text, adds a `Revised YYYY-MM-DD:` note under it with the new value and its count, plus a version row. None found:
say so in one line.

## 4. Report

Files written, files revised, and 3–5 headline numbers.
