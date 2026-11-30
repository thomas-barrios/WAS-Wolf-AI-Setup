# Brief: move everything from Note5 to DCS4 (one-shot, run ON Note5)

You are a Claude session on **Note5**. The user is retiring Note5: everything that lives only on Note5 must end up on **DCS4** (192.168.1.50, `ssh dcs4` works from Note5; DCS4 cannot reach Note5, so Note5 pushes). Attended run: the user is around; ask before anything not listed here.

## Hard rules

- **Never delete, move or overwrite anything on Note5.** Copy only. No `robocopy /MIR` or `/PURGE`, no `rm`, no `git clean`, no `git reset --hard`.
- On DCS4, copy into new or matching paths only; never overwrite a newer DCS4 file (`robocopy /XO`, or compare first).
- Secrets (`.env*`, keys, tokens, `SECRETS*`, `*.pem`, credentials json): copy only to the same relative path on DCS4, never commit them, list them by path (not content) in the report.
- Check free space on the DCS4 target drive before each copy over 5 GB (DCS4 had C: ~143 GB, D: ~63 GB free on 2026-11-30). If it doesn't fit: stop that item and report.
- No GPU work. Any KAS queue left running is stopped gracefully, never killed.

## Steps

1. **KAS queue + kas.db (most important, kas.db exists only on Note5).**
   `cd C:\Projects\KAS-Knowledge-Assimilation; git pull`, then
   `powershell -ExecutionPolicy Bypass -File .\kas-switchover-note5.ps1` (share mode to `\\DCS4\C$\KAS-Corpus\learning`). It stops the queue with `gpu-queue.STOP`, checkpoints the WAL, hashes and copies kas.db and the corpus delta, and logs to `C:\KAS-Corpus\learning\migrate-final.log`. If the share is not reachable, use `-Usb <drive>` or copy the same files with `scp` to `dcs4:C:/KAS-Corpus/learning/`, and check the SHA256 on both sides. Note: DCS4's Ollama tunnel was cut at 18:04 on 2026-11-30, so the last batch may have failed; the script still applies.
2. **Every repo in `C:\Projects`** (WAS, GTM, KAS, ROI, SFL, CIN, DCS-Max, WPC, any other): `git status`, `git stash list`, unpushed commits (`git log --branches --not --remotes`). Commit and push finished work per `~/.claude/CLAUDE.md` § Commit and push (pull --rebase, never force); for anything unclear (WIP, conflicts), push it to a branch `note5-final-<repo>` instead of main.
3. **Untracked + ignored data per repo** (`git status --ignored --short`, sizes): copy everything that is not on GitHub to DCS4 `D:\Projects\<same repo folder>\<same path>` with `robocopy /E /XO` over the `\\DCS4\D$` share, or `scp -r` if the share fails. Skip `.venv`, `venv`, `node_modules`, `__pycache__`, `.pytest_cache`, build output. On DCS4 the SFL repo folder is `SLF-Apex`.
4. **Data outside repos**: list every other folder on Note5 with project data (e.g. `C:\KAS-Corpus`, `C:\GTM*`, `D:\*`, `%USERPROFILE%\Documents` project folders, Ollama models not on DCS4). Copy project data with the same rules; for anything over 20 GB or personal, ask the user first.
5. **Claude state**: copy `%USERPROFILE%\.claude\projects` (transcripts + auto-memory) to DCS4 `C:\Users\Wolf\.claude\note5-projects\` (reference only; do not merge into DCS4's `projects`). The rest of `~/.claude` already syncs through WAS-Claude-Sync.
6. **Report**: write `.planning/handoff/note5-move.md` in this WAS repo: per item what was copied (source, target, files, GB, SHA256 for kas.db), what was pushed (repo, branch, sha), secrets copied (paths), what was skipped and why. Commit and push it. Then tell the user Note5 can be powered off, or what is still left.
