# Handoff: watch-Iris

Updated: 2026-12-01 18:50 · state: paused · last commit: see git log
Now: closed on the user's order relayed by SPOC ("sessions restarted at >55% come already 80-90% from clean restart, close them all")
Brief: `.planning/prompts/watch-Iris-brief.md`

## Progress

- [x] 5h 54 %, 7d 80 %: level `warn`; save notice sent to live sessions; table + proposals SPOC-Decision5/6/7 sent to SPOC

## Next

1. On restart: one tick of `~/.claude/agents/monitor.md` with last level `warn`, last pace `warn`; start the background watch and the `sleep 3600` table timer.
2. Send SPOC the table (changed rows only), including each session's context right after a clean start (user: restarted sessions come up at 80-90 %).

## Blockers

- ROI-supervisor-Sofia did not get the warn notice: send denied by auto mode ("Unsanctioned Communication"). Not retried; SPOC told.

## Notes for the next session

- Don't repeat the warn or pace messages while level and pace stay the same.
- SPOC-Decision5/6/7 still open at close. Next proposal number: SPOC-Decision8 or higher (check with SPOC).
- Table: `~/.claude/sessions/*.json` (live pid) + each transcript's last usage (context, model, mtime = idle); cost = sum of `cost_eq` per session_id in `~/.claude/usage/turns.csv`. Last table: contexts 55-82k, all sonnet.
- Own context was 55-64k within minutes of start, ~90k after one tick (the ~150-row ListAgents output is a large part): avoid ListAgents unless a message must go out.
- Log: `.claude/usage-watch.log`.
