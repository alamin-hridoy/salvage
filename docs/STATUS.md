# STATUS

Update at the end of every milestone. Newest entry first.

| Milestone | State | Date | Notes |
|---|---|---|---|
| M0 Scaffold + spikes | in progress | 2026-12-05 | branch m0-scaffold |
| M1 Upload + profile | in progress | 2026-12-11 | branch m1-upload |
| M2 Targets, locator, mapping | built, demo-site check open | 2026-12-18 | branch m1-upload, deployed to development (4.0.0) |
| M3 Transforms + dry run | built, demo-site check open | 2026-12-18 | same deploy; check = 183 OK, 13 NOOP, 26 SKIP, 21 ERROR, 2 CONFLICT |
| M4 Apply, snapshots, rollback, audit | not started | | |
| M5 Rovo agent + MCP | not started | | |
| M6 DC export recipes | not started | | |
| M7 Hardening (Marketplace cut, ADR-008) | not started | | |
| M8 Demo + submission | not started | | |

## Log
<!-- YYYY-MM-DD — milestone — what changed, what was cut, risks, verified facts moved in FORGE-NOTES -->
- 2026-12-18 — M2 + M3 — Built as one plan (ADR-010).
  - **Done:** mapping editor with suggestions, previews, draft, and an approve dialog that shows the diff; dry-run worker; Runs tab with progress, problems by cause, a cell table and the plan CSV; the seed script.
  - **Tested locally:** 515 tests. The planner matches all 245 expected cells. A browser walkthrough with the real page, resolvers, SQL (on SQLite) and worker against a fake Jira gave the expected totals and no Jira writes.
  - **Proven on the demo site:** the deploy and upgrade with the three Beta read-only scopes, and migrations v005–v007, including inline `INDEX`.
  - **Still to prove there:** the calls those scopes allow (V10), user search as the app (V29), how Jira returns saved rich text (V13), and the fixture totals. Needs the seed script, which hasn't been run yet.
  - **Cut:** nothing beyond ADR-008. Fields of team-managed projects are listed as not supported.
- 2026-12-11 — planning — Applied all six SPEC §10 cut lines and dropped the Marketplace listing (ADR-008). The browser computes the profile; 25 MB file cap (ADR-009). M1 plan approved.

## Open risks
- Rovo not available on judges' sites: the app must work without it.
- Rate limiting on large applies: show an ETA, resumable batches.
- Name clash for "Salvage" on Marketplace: check in M7.
- An importer vendor adds Data Center-specific features: move fast, and lean on recipes and rollback in the pitch.
- **Agent safety screening:** Atlassian screens Rovo agents "at its sole discretion" and can block a deploy or suspend Rovo API use (rovo-agent module docs). A held agent would cost the "Best Agents" bonus and the agent part of the video. Mitigation: the **first production deploy moves to the end of M5** (it was M7), so screening happens with M6–M8 as buffer. Keep the prompt factual and safety-focused (05-SECURITY rules), and record any screening message verbatim here.
- **Beta scopes:** the read-only field scopes are in Beta. If a call fails, the fallback is the classic `manage:jira-configuration`, which can also change Jira's configuration. That needs a decision first.
- **Forge SQL in development is capped at 128 MiB**, and every SELECT times out after 5 s (FORGE-NOTES V3g). The 20k-row performance test runs on staging (06-TEST-PLAN §4). Queries are keyset-paged and indexed.

Demo site: your-site.atlassian.net (expires around Mar 5, 2027)
