# STATUS

Update at the end of every milestone. Newest entry first.

| Milestone | State | Date | Notes |
|---|---|---|---|
| M0 Scaffold + spikes | in progress | 2026-12-05 | branch m0-scaffold |
| M1 Upload + profile | in progress | 2026-12-11 | branch m1-upload |
| M2 Targets, locator, mapping | not started | | |
| M3 Transforms + dry run | not started | | |
| M4 Apply, snapshots, rollback, audit | not started | | |
| M5 Rovo agent + MCP | not started | | |
| M6 DC export recipes | not started | | |
| M7 Hardening (Marketplace cut, ADR-008) | not started | | |
| M8 Demo + submission | not started | | |

## Log
<!-- YYYY-MM-DD — milestone — what changed, what was cut, risks, verified facts moved in FORGE-NOTES -->
- 2026-12-11 — planning — Applied all six SPEC §10 cut lines and dropped the Marketplace listing (ADR-008). The browser computes the profile; 25 MB file cap (ADR-009). M1 plan approved.

## Open risks
- Rovo not available on judges' sites: the app must work without it.
- Rate limiting on large applies: show an ETA, resumable batches.
- Name clash for "Salvage" on Marketplace: check in M7.
- An importer vendor adds Data Center-specific features: move fast, and lean on recipes and rollback in the pitch.
- **Agent safety screening:** Atlassian screens Rovo agents "at its sole discretion" and can block a deploy or suspend Rovo API use (rovo-agent module docs). A held agent would cost the "Best Agents" bonus and the agent part of the video. Mitigation: the **first production deploy moves to the end of M5** (it was M7), so screening happens with M6–M8 as buffer. Keep the prompt factual and safety-focused (05-SECURITY rules), and record any screening message verbatim here.
- **Forge SQL in development is capped at 128 MiB**, and every SELECT times out after 5 s (FORGE-NOTES V3g). The 20k-row performance test runs on staging (06-TEST-PLAN §4). Queries are keyset-paged and indexed.

Demo site: your-site.atlassian.net (expires around Mar 5, 2027)
