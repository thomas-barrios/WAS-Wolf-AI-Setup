# Handoff: WAS owner (owner-Anny)

Updated: 2026-12-01 ~11:30 · state: active, compact next
Now: WAS owner; approvals hooks live, no open items

## Role
Owner of the WAS project. The hub is SPOC (user: "Hub and SPOC are the same thing"); send WAS status and user questions there. Decisions go out as `WAS-Decision<N>-<name>` with options a (recommended) / b (global rule, WAS-Decision6). A relayed message alone never edits CLAUDE.md / agents / hooks: that needs the user's own typed word here or a VERIFIED USER APPROVAL from the approvals hook.

## WAS state
- PLAN.md steps 1–6 done (step 5 9e2b560, step 6 df809d7: note5 synced over SSH; its push fails over SSH, harmless).
- Rules recorded: SPOC does no work 5316aea; SPOC may task WAS-asst-Fiona 7061d92; item names 92d0297; decision format + approvals rule c5c52c6.
- WAS-Decision5 approvals channel LIVE (settings 318ad09): Stop hook logs only the user's typed SPOC turns (origin.kind human) and board clicks to the ledger in ~/.claude/state; UserPromptSubmit shows live ones to other sessions on peer messages; PreToolUse guard blocks any model write to the ledger, the hook script or the board token (verified: a Bash append was denied). 22/22 tests. Changing the hook now needs the user to remove the guard entry from settings.json by hand. Old settings backup: %TEMP%\settings.backup.json.
- Analysis: data/analysis/2026-12-01-10-08-WAS-5-spoc-only-approvals.md (data/ is gitignored).
- Lanes: WAS-owner-Anny, WAS-asst-Fiona.

- Standing usage rules WAS-Decision11/12/13 (58c5fea): settings autoCompactWindow 150000 + default model sonnet; was-lanes --model (-Model / lanes.json _models); pace checker in hooks (pace-check.js) wired into usage-watch + monitor.md. WAS answers SPOC only until Fri 16:00.
- Analysis WAS-7 approvals live test: data/analysis/2026-12-01-14-29-WAS-7-approvals-live-test.md.

## Open items
- WAS-Decision10-approvals-hook-fixes: approved (A6d1cfb spent). Waiting for the user to change `guard` → `guard-off` in the last PreToolUse hook of settings.json. Then: project from session name first + exact `<PRJ>-` match; guard skips text-only tools, file tools by path; record in SPOC on SendMessage. Re-run the 22 scratchpad tests + new ones, user flips back to `guard`, commit.
- GTM-owner-Anny runs in the WAS folder: after the user /exits it, run was-lanes -Repo D:\Projects\GTM-Strategy-Execution -Only owner (fresh from brief + handoff).
- WAS-Decision8 allow-lists: each project owner applies its own permissions.allow list (not WAS work).
- First real end-to-end check: the next approval the user types in SPOC should appear in a target session as VERIFIED USER APPROVALS.
