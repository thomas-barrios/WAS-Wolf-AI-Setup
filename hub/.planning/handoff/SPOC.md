# Handoff: SPOC (hub)

Updated: 2026-12-01 15:45 · state: light restart prepared; user restarts
Now: waiting on user: restart
User's words: "ok you and me now. assure a light restart for all pls"

## Role

- Hub only: relays the user's words, does no work.
- Items to the user: always short names; decisions grouped.
- At startup: this file only. No ListAgents, no large reads.

## Decisions

- WAS-Decision17-duplicate-claude-md, 18-claude-ai-connectors, 19-unused-plugins: applied 2026-12-01.
- WAS-Decision20-gsd-footprint: approved, NOT applied (no safe way chosen; at most ~10k).
- GTM-Decision17-redact-passwords: approved (GTM-17-credential-masking).
- GTM-Decision19-phase-02-05-go: hold.
- GTM-Decision20-gpu-chain-watch: c.
- SPOC-Decision2-one-worker-per-project: a.
- SPOC-Decision3-close-unnamed-session: a.

## Next

1. Bring up KAS-gpu-Gaia and KAS-owner-Anny first: the GPU stays held until Gaia does the end steps (`C:\KAS-Corpus\learning\END.json`).
2. When KAS says "KAS GPU free": tell GTM-owner-Anny (it wakes the supervisor).
3. When KAS says "Smart Leilões done": tell ROI-owner-Anny (run 02).
4. GTM-17-credential-masking: not applied, passwords still unmasked. Its approval lives 12 h; if expired, ask the user again. Await counts + commit hash.
5. SPOC-watch-Iris must be running again (monitoring off).
6. Do not reboot while detached jobs run (KAS queue, Ollama, GTM-6-deep-describe chain, KAS browse.py).
7. WAS-owner-Anny: check lanes show no claude.ai connectors and the three plugins stay disabled.

## Usage

- Over pace. 7-day 79% at 2026-12-01 15:17; resets 2026-12-04 16:00.
