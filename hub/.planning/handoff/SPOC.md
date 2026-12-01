# Handoff: SPOC (hub)

Updated: 2026-12-01 18:50 · state: all sessions but SPOC ordered closed (owners report back)
Now: waiting on owners' close reports
User's words (2026-12-01): "sessions restarted at >55% come already 80-90% from clean restart, close them all"

## Role

- Hub only: relays the user's words, does no work.
- Items to the user: always short names; decisions grouped.
- At startup: this file only. No ListAgents, no large reads.

## Decisions

- WAS-Decision17-duplicate-claude-md, 18-claude-ai-connectors, 19-unused-plugins: applied 2026-12-01.
- WAS-Decision20-gsd-footprint: approved, NOT applied (no safe way chosen; at most ~10k).
- GTM-Decision17-redact-passwords: approved (GTM-17-credential-masking).
- GTM-Decision19-phase-02-05-go: held.
- GTM-Decision20-gpu-chain-watch: c.
- SPOC-Decision2-one-worker-per-project: a.
- SPOC-Decision3-close-unnamed-session: a.
- SPOC-Decision5-close-ROI-pair, 6-close-idle-supervisors, 7-Ada-on-demand: superseded by the close order.

## Open

- GTM-17-credential-masking: PARTIAL. 20 rows / 56 values masked; ~7,271 content rows + derived text still unmasked. Approval A431315 is spent.
- GTM-Decision21-finish-masking: open. Command in GTM `.planning/handoff/w3-Joana.md` (commit 3986f60).
- ROI-supervisor-Sofia missed SPOC-watch-Iris's usage notice (blocked by auto mode).

## Next

1. Collect the owners' close reports.
2. When sessions restart: KAS-gpu-Gaia and KAS-owner-Anny first if the GPU is still held (end steps, `C:\KAS-Corpus\learning\END.json`).
3. When KAS says "KAS GPU free": tell GTM-owner-Anny (it wakes the supervisor).
4. When KAS says "Smart Leilões done": tell ROI-owner-Anny (run 02).
5. SPOC-watch-Iris must be running again (monitoring off while closed).
6. Do not reboot while detached jobs run (KAS queue, Ollama, GTM-6-deep-describe chain, KAS browse.py).
7. WAS-owner-Anny: check lanes show no claude.ai connectors and the three plugins stay disabled.

## Usage

- Over pace. 7-day 80% on 2026-12-01; resets 2026-12-04 16:00.
