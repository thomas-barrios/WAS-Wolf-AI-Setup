# Handoff: <code>-<Name>

<!-- .planning/handoff/<code>-<Name>.md, one per lane, rewritten in place (it is state, not history; no
     Document versions table). The lane writes it; supervisor, monitor and a resumed session read it.
     Keep it under ~40 lines. Times local, YYYY-MM-DD HH:MM.
     "Now:" is read by the progress board (Run · sessions column): rewrite it whenever the lane starts
     something new or starts waiting; start it with "waiting on" when the lane cannot move. -->

Updated: <YYYY-MM-DD HH:MM> · state: running | paused | blocked | done · last commit: <sha> <subject>
Now: <one line, ≤ 60 chars: what this lane is doing ("describing batch 3/21") or "waiting on <who>: <what>">
Brief: `.planning/prompts/<code>-<Name>-brief.md`

## Progress

- [x] <plan or step> (<sha>)
- [ ] <plan or step>

## Next

1. <the exact next step: file, command, item ID>

## Blockers

<!-- Each with who must act and what they must do. "none" when clear. -->
- none

## Notes for the next session

<!-- Facts the next context needs and cannot get cheaply from git: a reusable helper, a dead end tried,
     a command that must run first. Not a diary. -->
- <fact>
