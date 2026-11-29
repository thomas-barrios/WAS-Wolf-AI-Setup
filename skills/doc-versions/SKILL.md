---
name: doc-versions
description: Archive-before-edit versioning for project documents (revised/<name>-vNN.md plus a "## Document versions" table). Use before editing any Markdown doc in a project whose CLAUDE.md has a "Document versions" rule, or when the user asks to version, restore or compare a document.
---

# Document versions

Opt-in per project: applies only when the project's `CLAUDE.md` has a Document versions rule. Its scope and exemptions win over this file (typical exemptions: generated `data/sessions/`, GSD-managed `.planning/STATE.md`, `config.json`, `phases/`, `quick/`, and code).

## Before editing a doc

```
node ~/.claude/skills/doc-versions/archive.js <file.md> [<file.md> ...]
```

It copies each file unchanged to `<its folder>/revised/<name>-vNN.md` (NN = the version being archived, from the top table row, or v01 when there is no table) and prints the row to add. `CONFLICT` = the archive exists and differs: the last edit has no row yet; add it, rerun. Never overwrite or edit anything in `revised/`.

## Editing

- The live file name has no version number, so links never break.
- The last section of the live file is `## Document versions`: `| Version | Date (local) | By | What changed |`, one row per edit, newest on top, the top row is the current version. Never edit older rows. A file without the table gets it on its next edit (earlier history as `v01`).
- Further edits to the same file in the same session: no new archive (do not rerun the script); extend the top row's "What changed".

## revised/

Fail-safe history only. Never search, grep, glob, read or cite a `revised/` folder unless the user asks to restore or compare. Restore = copy the archive over the live file after archiving the live one, plus a row `Restored vNN`.

## Turning it on in a project

Add to the project's `CLAUDE.md`:

```
*   **Document versions**: before editing any project doc, run the `doc-versions` skill (archive to `<folder>/revised/<name>-vNN.md`, version-free live name, `## Document versions` table last). Exempt: <list>. Never read `revised/` unless asked to restore.
```

Analysis write-ups follow the same rule through the `write-analysis` skill.
