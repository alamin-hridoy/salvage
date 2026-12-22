# STATUS

Update at the end of every milestone. Newest entry first.

| Milestone | State | Date | Notes |
|---|---|---|---|
| M0 Scaffold + spikes | in progress | 2026-12-05 | branch m0-scaffold |
| M1 Upload + profile | in progress | 2026-12-11 | branch m1-upload |
| M2 Targets, locator, mapping | done, proven on the demo site | 2026-12-20 | branch m1-upload, deployed to development (4.0.0) |
| M3 Transforms + dry run | done, proven on the demo site | 2026-12-20 | same deploy; check = 183 OK, 13 NOOP, 26 SKIP, 21 ERROR, 2 CONFLICT |
| M4 Apply, snapshots, rollback, audit | done, proven on the demo site | 2026-12-20 | branch m4-apply, deployed to development (5.0.0); check = 183 APPLIED, then rollback with ACME-3 as DRIFT |
| M5 Rovo agent (MCP cut, ADR-008) | done, proven in Rovo Chat | 2026-12-20 | branch m5-agent, deployed to development (5.1.0); check = 06-TEST-PLAN §3 step 7 |
| M6 DC export recipes | built, not run on a real Jira Data Center | 2026-12-20 | branch m6-recipes, deployed to development; PostgreSQL and MySQL only (ADR-008) |
| M7 Hardening (Marketplace cut, ADR-008) | done, in production | 2026-12-20 | development 6.2.0, production 3.1.0; not tested without Rovo or as a non-admin |
| M8 Demo + submission | done, submitted to Codegeist | 2026-12-21 | README, PRIVACY, 09-VIDEO-SHOT-LIST, 10-DEVPOST |

## Log
<!-- YYYY-MM-DD — milestone — what changed, what was cut, risks, verified facts moved in FORGE-NOTES -->
- 2026-12-22 — judge test without Rovo — **The README's full run works on a new site without Rovo**, installed from the installation link the way a judge would (V56).
  - **Site:** a new free Cloud Developer Bundle site with no Rovo button. Its name stays out of the repository, like the demo site's.
  - **Install and first load:** the installation link installed production 3.1.0 without problems. The admin page was ready about 10 seconds after the first opening, storage setup included.
  - **Quick look:** Load demo data gave 35 rows and both maps, with the expected column profile. The Recipes tab wrote the PostgreSQL SQL.
  - **Full run:** the seed script, then Suggest mapping (it chose Risk score by itself on this new site) and Critical → Severe. Dry run: 145, 11, 1, 16, 2. Apply: 145 written to 31 issues, 0 drift, 0 failed. ACME-4 read Severe. After a manual change of ACME-3's score, the rollback restored 144 and kept 1 as drift. Read back from Jira: everything is at the start values, except the score changed by hand.
  - **Logs:** no errors or warnings, and no cell values, names or emails.
  - **Instructions corrected:** the gear menu has **Jira apps** (Jira's own settings) and **Marketplace apps** (where Salvage is). README and Devpost text now name Marketplace apps (V57). The agent's reply text in `core/rovo/replies.ts` still says "Jira settings > Apps > Salvage". Changing it needs a production deploy, so it stays as it is during the judging.
  - **Seen, not a Salvage bug:** on the test laptop, a container that restarted every few seconds made Chrome drop requests (`ERR_NETWORK_CHANGED`). When the first request of the page was dropped, the page showed "Something went wrong", and Try again fixed it. Possible later improvement: retry a read once after a network error.
  - **Still not tested:** a non-admin user, whether Jira sends no emails during an apply (V11), and the recipes on a real Data Center.
- 2026-12-21 — submission — **Submitted to Codegeist 2026**, in Apps for Software Teams, with the bonus prize Best Agents. It can be edited on Devpost until Dec 23, 02:00 Dhaka time.
  - **Repository:** public, and checked without a login: the pages open and a fresh clone works.
  - **Video:** public on YouTube, 2:55 (https://youtu.be/JheKnECn_2s). The link is in the README and the Devpost text.
  - **Rules:** read again on Dec 21. New for us: a write-up for the bonus prize, now in 10-DEVPOST.
  - **Devpost limit:** "Try it out" links can have 255 characters, and the installation link is longer. That field gets the README's install section; the full link is in the testing instructions.
  - **Until Feb 3, 2027:** keep production deployed and the installation link working. Open the link again after every production deploy.
  - **Not tested:** a site without Rovo, a non-admin user, whether Jira sends no emails during an apply (V11), and the recipes on a real Data Center.
- 2026-12-20 — production 3.1.0, installation link and video — **The README's full run works on the production version**, installed fresh on the demo site.
  - **Production run, without Rovo Chat:** ready 19 seconds after the first opening, storage setup included. 145, 11, 1, 16, 2 in the dry run, 145 written, then 144 restored and 1 drift. Read back from Jira: only the score changed by hand differs from the start.
  - **Installation link:** created, and in the README and the Devpost text. Its page shows the right permissions and contacts. Tested on the demo site after removing both versions, because the link refuses a site that already has the app (V54): it installed production 3.0.0 in about a minute. Development isn't installed there any more.
  - **Account reports (ADR-014):** Atlassian requires these from every app that stores personal data (V46). Salvage reports its stored accounts every week and erases closed ones. Tested on the demo site with Atlassian's test accounts (V51). This added the scope `report:personal-data`, so both environments got a new major version.
  - **Dropdowns and tabs:** all 17 dropdowns open fully, also next to the Rovo panel and in a small window. Every visited tab stayed underlined, because of the tabs package (V55). Fixed in 3.1.0, which changes nothing else. The installation link stayed the same, and the developer console shows that it now stands for this deployment.
  - **Video:** 2:55, with captions, recorded on production 3.1.0. 183 values written, then 182 restored and 1 drift. Five frames of it are in `docs/media/` for the Devpost gallery.
  - **Known weakness:** the agent can still merge two old values into one option. In one take it mapped both Critical and Extreme to Severe, although its prompt says not to. It named both in its answer, and the approval dialog lists them. So the prompt only lowers the chance, and the person who approves has to look.
  - **Open:** public repository (the support and privacy links on the install page point to it), YouTube upload, submission. Not tested: a site without Rovo, a non-admin user, whether Jira sends no emails during an apply (V11), and the recipes on a real Data Center.
- 2026-12-20 — rehearsal on the demo site — **The whole flow works on a real Jira** (06-TEST-PLAN §3, steps 1–5, 7 and 9), on development 5.3.0 and 5.4.0.
  - **Full mapping, drafted by the agent:** 183 OK, 13 no change, 26 skipped, 21 errors, 2 conflicts. Apply wrote 183 values, none failed. After a manual edit, the rollback restored 182 and kept 1 as drift. All 31 issues were read back from Jira and compared with the start.
  - **README steps without Rovo:** 145, 11, 1, 16, 2, then 144 restored and 1 drift.
  - **Agent:** drafts the mapping, explains all seven problem types, ignores an order hidden in an uploaded file, and refuses to approve or apply.
  - **Logs:** no errors and no cell values, emails or account IDs.
  - **Fixed:** the seed script failed on new sites, because Jira no longer lets anyone limit a global context (V27). Salvage refused a field when the project's own context didn't cover the issue type, where Jira falls back to the global one (V47). The agent merged two old risk levels into one option; its prompt now forbids that, which isn't enough on its own (see the entry above).
  - **Corrected:** "Suggest mapping" leaves `score` empty on sites with other score fields, so the README now says what to choose.
  - **Open:** production deploy with these fixes, installation link, second site without Rovo, non-admin test, video, submission. Not checked: whether Jira sends no emails during an apply (V11).
- 2026-12-20 — production — **2.1.0**, with M6 and M7. Eligible for Runs on Atlassian. Not installed anywhere, and no installation link yet. It went out before the rehearsal, so a fix may need another deploy.
- 2026-12-20 — M7 + M8 preparation — Security review, fixes and texts (ADR-013).
  - **Review:** no high-severity finding. All 29 entry points check for admin rights first (21 resolvers, 8 actions).
  - **Fixed:** deleting an import right after cancelling a run could leave cells behind; a database error could have put a value in the app logs; the M0 endpoints and the Diagnostics section are gone. The app has no open npm advisories; 12 remain in the admin page's packages, not in the built page.
  - **Corrected:** the documents promised an automatic deletion after 30 days, which was cut. The new PRIVACY.md also covers Rovo and the account IDs in the audit trail.
  - **Written:** README for judges, MIT license, privacy policy, shot list, Devpost text.
  - **Not proven:** nothing has run against a real Jira site yet, apart from deploys and installs. The numbers in the texts come from tests with a simulated Jira.
  - **Open:** rehearsal on the demo site, installation link, test on a second site without Rovo, non-admin test, public repository, video, submission. Re-read the rules page in a browser; it refuses automated downloads.
- 2026-12-20 — M6 — Export recipes (ADR-012).
  - **Done:** six recipes for PostgreSQL and MySQL, the Recipes tab with a copy button, and the agent's eighth action, `generate-export-sql`.
  - **Fixed on the way:** exports with dates couldn't go into date fields, and one user without an email or with a reused username made Salvage refuse the whole user map.
  - **Tested:** 714 tests. `npm run check:recipes` runs every recipe on real PostgreSQL 16 and MySQL 8.4 servers in read-only sessions, and the import code accepts the results (16 tests). Recipes tab checked in Chrome with a stand-in for Jira.
  - **Not proven:** the recipes on a real Jira Data Center database. The test database is invented, built from Atlassian's docs (FORGE-NOTES V21, V40–V42).
- 2026-12-20 — production — **First production deploy: 2.0.0**, with M5. Eligible for Runs on Atlassian. The deploy printed no screening message. Not installed anywhere, and no installation link created yet (V16). The first try failed with a timeout in `forge lint`; the second worked.
- 2026-12-20 — M5 — The Rovo agent with seven actions.
  - **Done:** list imports, import profile, Jira fields, field options, save a draft mapping, start a dry run, dry-run report. Replies stay under 8 KB. The prompt holds the 05-SECURITY rules word for word, plus the mapping format. The admin page and the agent now share their logic in `src/services/`.
  - **Tested locally:** 643 tests. End to end with the real actions: the agent saves a draft, can't start a dry run before a person approves, then starts one and gets the fixture totals (183 OK, 13 NOOP, 26 SKIP, 21 ERROR, 2 CONFLICT). Nothing was written to Jira. Other tests check that the agent's code doesn't load the file that writes to Jira, and that prompt, manifest and code name the same actions.
  - **Proven on the demo site:** only the deploy, and Runs on Atlassian eligibility of 5.1.0.
  - **Still to prove there:** everything that needs Rovo itself. Does the agent appear in chat, does the admin check work inside an action (V7, V18), does it pick the right actions and write valid mapping JSON, and does it ignore the injection row (06-TEST-PLAN §3 step 7)?
  - **Moved:** `generate-export-sql` comes with M6.
- 2026-12-20 — M4 — Apply, rollback and the Audit tab (ADR-011).
  - **Done:** apply and rollback runner (25 issues per batch, snapshot before write, drift checks, resume after a crash), confirm dialogs, live counts with time left, Audit tab with CSV export, results CSV.
  - **Tested locally:** 565 tests. End to end against a fake Jira: 183 APPLIED; after a manual edit, rollback gives 182 ROLLED_BACK and 1 DRIFT. Also covered: a lost answer after a write, cancel halfway, a failed apply, refused fields, no permission to edit quietly.
  - **Proven on the demo site:** the deploy and upgrade with `write:jira-work`, and Runs on Atlassian eligibility of 5.0.0.
  - **Still to prove there:** everything listed under M2 + M3, real writes as the app (V33, V34), whether the app may edit without notifying (V11, V35), and names in the Audit tab (V36).
  - **Cut:** strict mode and auto-purge (ADR-008), and the 20,000-row performance test on staging (2026-12-20, to protect time for the video). Don't claim tested performance at 20,000 rows.
  - **Note:** a deploy that adds a scope needs `forge deploy --approve MAJOR_VERSION_RULE`.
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
- An importer vendor adds Data Center-specific features: move fast, and lean on recipes and rollback in the pitch.
- **Agent safety screening:** Atlassian screens Rovo agents "at its sole discretion" and can block a deploy or suspend Rovo API use (rovo-agent module docs). A held agent would cost the "Best Agents" bonus and the agent part of the video. The first production deploy went through on 2026-12-20 without a screening message, but Atlassian can still act later. Keep the prompt factual and safety-focused (05-SECURITY rules), and record any screening message verbatim here.
- **Beta scopes:** the read-only field scopes are in Beta. If a call fails, the fallback is the classic `manage:jira-configuration`, which can also change Jira's configuration. That needs a decision first.
- **Forge SQL in development is capped at 128 MiB**, and every SELECT times out after 5 s (FORGE-NOTES V3g). The 20k-row performance test was cut on 2026-12-20, so behaviour at that size is untested. Queries are keyset-paged and indexed.

The demo site expires around Mar 5, 2027.
