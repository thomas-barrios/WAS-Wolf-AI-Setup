# Handoff: watch-Iris

Updated: 2026-12-01 after restart · state: watching · last commit: see git log
Now: waiting on the background `usage-watch.js --last warn --pace warn` and the `sleep 3600` table timer
Brief: `.planning/prompts/watch-Iris-brief.md`

## Progress

- [x] 5h 54 %, 7d 80 %: level went to `warn`; save notice sent to live sessions; table + proposals SPOC-Decision5/6/7 sent to SPOC

## Next

1. On a watch exit: one tick of `~/.claude/agents/monitor.md` with last level `warn`, last pace `warn`; restart the watch.
2. On the timer: send SPOC the table (changed rows only); re-arm `sleep 3600`.

## Blockers

- ROI-supervisor-Sofia did not get the warn notice: send denied by auto mode ("Unsanctioned Communication"). Not retried; SPOC told. User decides.

## Notes for the next session

- Don't repeat the warn or pace messages while level and pace stay the same.
- Next proposal number: SPOC-Decision8 or higher (check with SPOC).
- Table: `~/.claude/sessions/*.json` (live pid) + each transcript's last usage (context, model, mtime = idle); cost = sum of `cost_eq` per session_id in `~/.claude/usage/turns.csv`. Last table: contexts 55-82k, all sonnet.
- ListAgents is ~150 rows, mostly offline duplicates: use the interactive row and its ref.
- Log: `.claude/usage-watch.log`.
