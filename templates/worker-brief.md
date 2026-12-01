# <code>-<Name> brief: <one-line goal>

<!-- Copy to .planning/prompts/<code>-<Name>-brief.md. Check before launch:
     node ~/.claude/hooks/brief-lint.js <this brief> <supervisor prompt> [--phase <phase dir>]
     Every section is required unless marked optional. Comment lines are ignored by the linter. -->

Lane: <code>-<Name> · supervisor: <code>-<Name> · start: <sha>
Phase budget: 20 pts
Round limit: 2

## Goal

<What the user gets, two lines at most.>

## Done when

<!-- Each line = one check a script decides: a command and its exit code, a count, a number.
     Prefer reconciling against an outside fact (golden file, upstream total) over "tests pass". -->
- `<test command>` exits 0
- `<check command>` reports <N> of <N>
- every item in `<items file>` has `test.verdict` PASS on the final pass

## Must not

<!-- Boundaries next to the done condition, so passing cannot be bought by cheating. -->
- delete, skip or weaken a test, widen a limit, or re-record a baseline (TEST-LOOSENED is the user's call)
- write outside `## Scope`
- push, deploy, send, share, or write outside the repo
- `git reset`, `git add -A`, a bare `git commit` (always `git commit -m "..." -- <paths>`)

## Scope

<!-- Paths this lane may write. A commit touching anything else triggers SCOPE.
     Shared files (append-only, any lane): list them under "shared:" with the rule. -->
- `<dir>/**`
- shared: `<file>` (append your own block only; commit at once)

## Plans

<!-- Optional for brief-driven runs. One line per plan: NN Title [size: trivial|small|large]: item IDs.
     trivial = final pass only · small = parallel pass on its items · large = parallel pass + regression sample. -->
- 01 <Title> [size: small]: <ID>, <ID>

## Decided before launch

<!-- Every question the worker could hit, answered now. A worker does not ask mid-run; it guesses. -->
<!-- Item names: anything numbered that reaches the user (decision, step, plan, phase, note) carries a short name, e.g. `PLAN-5-board-sync`; never a code + number alone. -->
<!-- Decisions: `<PRJ>-Decision<N>-<short-name>: case`, options a (recommended) / b / n with pros/cons; batch unless urgent (WAS-Decision6). -->
- <question> → <answer>

## Open questions

none

## Handoff

`.planning/handoff/<code>-<Name>.md` (format: `~/.claude/templates/handoff.md`). Update it at the end of every
plan, before any pause, and when the usage watch asks you to save.
<!-- Usage (WAS-Decision11/12/13): the lane runs on sonnet unless "_models" in lanes.json says otherwise; it
     auto-compacts within a 200k window, so the handoff must hold everything needed to resume; on a "Context watch"
     message, commit and update the handoff before the next step. -->
