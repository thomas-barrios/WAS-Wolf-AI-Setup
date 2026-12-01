# Handoff: watch-Iris

Updated: 2026-12-01 15:31 · state: paused · last commit: 9fe6a32 SPOC team handoffs before restart
Now: waiting on restart: all windows close, SPOC restarts fresh
Brief: `.planning/prompts/watch-Iris-brief.md`

## Progress

- [x] First tick, first cost/context table and 3 proposals sent to SPOC
- [x] Pace warning sent to WAS, GTM, KAS, ROI owners and SPOC (don't repeat while pace stays `warn`)

## Next

1. Run one tick of `~/.claude/agents/monitor.md` with last level `ok`, last pace `warn`; then the background `usage-watch.js --last <level> --pace <status>`.
2. Send SPOC the hourly table (changed rows only; GTM sessions not yet measured); re-arm `sleep 3600`.

## Blockers

- none

## Notes for the next session

- At 15:30: level ok, 5h 51 % (reset 17:20), 7d 79 % (reset 12-04 16:00); pace warn: 13 pts used today vs 6 allowed; no session over 150k.
- Next proposal number: SPOC-Decision5 or higher (SPOC used Decision4 itself); check with SPOC. Decisions 1-3 are SPOC's to track.
- Table: `~/.claude/sessions/*.json` (live pid) + each transcript's last usage (context, model, mtime = idle); cost = sum of `cost_eq` per session_id in `~/.claude/usage/turns.csv`.
- ListAgents is ~140 rows, mostly offline duplicates: use the interactive row and its ref.
- Log: `.claude/usage-watch.log`.
