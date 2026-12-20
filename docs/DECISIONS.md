# Decisions (ADRs)

## ADR-001 — Custom UI for the admin page
**Context:**
- UI Kit's FilePicker is in Preview and tied to the Forge Object Store, which is also in Preview.
- UI Kit text-field file inputs don't expose file contents.
- We need full browser file APIs, plus SHA-256 hashing with Web Crypto.

**Decision:** Custom UI (React + Vite + Atlaskit + papaparse) for `jira:adminPage`. Parse in the browser and send chunked invokes of 400 KB or less.

**Consequences:** a build step for the UI, and a CSP to respect (V17).

## ADR-002 — Forge SQL for storage
**Context:** up to 20k rows × 7 targets = 140k cells. We need counts by status, joins and paging. KVS values are capped (240 KiB) and can't do aggregates.

**Decision:** Forge SQL (one database per install), with the migrations in `adapters/store/migrations.ts`.

**Consequences:**
- No foreign keys; we enforce relations in code.
- Requests are capped at 1 MiB, so INSERTs are batched.

## ADR-003 — The agent drafts, humans approve and apply
**Context:** CSV cells are untrusted and reach the agent's context, so prompt injection is possible. Judges value safety.

**Decision:**
- The agent can read, save DRAFT mappings, and start read-only dry runs on APPROVED mappings.
- Apply and rollback exist only behind admin-page buttons with a confirmation step.
- MCP tools are read-only.

**Consequences:** one more click for the admin, and a much stronger safety story.

## ADR-004 — Writes as the app, actor in the audit log
**Context:** the runner executes in a queue consumer, where user context may not be available (V8).

**Decision:** use `asApp()` for Jira reads and writes in the runner. Every run records `started_by` (accountId). The audit log is the source of truth for "who".

**Consequences:** Jira's issue history shows the app as the author. Document this in the listing.

## ADR-005 — No LLM inside the app
**Context:**
- Forge LLMs are optional and billed.
- Judges' sites may lack Rovo.
- Runs on Atlassian matters for trust.

**Decision:** the in-app suggester is deterministic. The only AI is the Rovo agent, which Rovo hosts.

**Consequences:** mapping suggestions in the UI are simpler, but the app is predictable and testable.

## ADR-006 — "Empty means unchanged" by default
**Context:** Atlassian's docs warn that native CSV update can reset unspecified columns. Admins fear that.

**Decision:** `emptyCell: skip` is the default. Clearing needs the explicit `clear`, shown with a red warning.

## ADR-007 — How Forge SQL migrations run
**Context:**
- Forge SQL doesn't apply DDL by itself. The app has to orchestrate `migrationRunner`, and the docs say to use only one `migrationRunner.run()` invocation per app (FORGE-NOTES V3c).
- `avi:forge:installed:app` fires on install. `avi:forge:upgraded:app` fires **only on major versions**, so a table added in a minor release would never be created if we relied on lifecycle events alone.
- DDL is limited to 25 requests per minute per install. Resolvers time out at 25 s, and queue consumers can run for 900 s.
- Duplicate migration runs racing each other would waste DDL quota and could fail.

**Decision:**
- A `trigger` on `avi:forge:installed:app` and `avi:forge:upgraded:app` (function `on-lifecycle`) pushes `{kind: "migrate"}` to the `salvage-runs` queue.
- Every resolver and Rovo action first calls `schemaReady()`, which compares `migrationRunner.list()` with the app's migration names. A positive result is cached in the function instance; a negative one never is. If the schema is incomplete, the call pushes a migrate event and returns `{schemaReady: false}` without doing anything else. The admin page shows "Setting up storage…" and retries. Rovo actions reply that Salvage is still setting up.
- **Every migrate event is pushed with `concurrency: {key: "salvage-migrate", limit: 1}`**, so only one migration runs at a time per install. Concurrency keys are per installation and shared across queues (FORGE-NOTES V4b).
- The `runner` consumer is the **only** caller of `migrationRunner.run()`. It retries for up to 60 s, then throws so that async events retry it within the retention window.
- DDL is additive and idempotent (`CREATE TABLE IF NOT EXISTS`), with no destructive changes.

**Consequences:**
- The first page load after an install or upgrade may show "Setting up storage…" for up to about a minute.
- Duplicate migrate events can occur. They're harmless because they're serialised and idempotent.
- There's one extra module (`trigger`) and one extra SQL read per cold function instance.

## ADR-008 — Scope cuts for the deadline (2026-12-11)
**Context:** on Dec 11, M0 was still open and M1–M8 hadn't started, with the deadline on Dec 23, 02:00 Dhaka (07-CODEGEIST).
**Decision:** apply all six SPEC §10 cut lines now instead of waiting to fall behind: `rovo:mcp`, the Oracle and SQL Server recipe dialects, the `externalIssueId` locator, multi-user and multi-select transforms, the 30-day auto-purge (manual delete stays), and strict mode. Also drop the Marketplace listing (M7 becomes hardening only).
**Consequences:**
- Bonus target is Best Agents only (a submission can win one bonus anyway).
- No `scheduledTrigger` module. Retention is the manual "Delete job".
- Schedule: about one milestone per 1–2 days, video and submission on Dec 21–22.
- The "never cut" list in SPEC §10 is unchanged.

## ADR-009 — The browser computes the column profile (2026-12-11)
**Context:** the M1 prompt had `finishUpload` compute the profile, which means reading every row back from Forge SQL inside a resolver: 25 s function limit, 4 MiB response limit and 5 s per SELECT (FORGE-NOTES V3f).
**Decision:** the browser, which already holds every parsed row, runs the same pure `core/csv/profile.ts` and sends the result with `finishUpload`. The server validates it with zod, re-truncates every sample and top value to 50 characters, checks the stored row count, and stores it. Files are capped at 25 MB so a few uploads can't fill the 128 MiB development database.
**Consequences:**
- The profile is advisory (display and mapping suggestions). The dry run always reads the stored rows, so a wrong profile can't change what gets written.
- One pure profiler, shared by the UI build and the tests.


## ADR-010 — How mapping and the dry run work (2026-12-18)
**Context:** building M2 and M3 showed four places where the design didn't hold.
- Jaro-Winkler at 0.88 alone maps only 2 of the 5 fixture fields (`score` against "Risk score" is too far apart).
- A run works in batches of 500 rows, and duplicate rows can sit in different batches.
- Reading field contexts needs an admin (FORGE-NOTES V10), and the queue consumer has no user (V8).
- `jobs.mapping_json` holds only the latest mapping, so an edit would lose the version a run used.

**Decision:**
1. **Suggester:** a column also matches a field when all its words appear in exactly one compatible field name. A tie suggests nothing.
2. **Duplicates** are resolved once, over the whole run, after the last batch. They're grouped in SQL by issue, target and a hash of the new value. One event processes the batches in order from a stored position, one run at a time, and hands over to a new event after 10 minutes.
3. **Field details** (kind, contexts, options) are read as the admin when the run starts, and stored in `runs.fields_json`.
4. **Approved mappings** are kept in `mapping_versions`, keyed by job and hash. Runs refer to that copy.

**Consequences:**
- A field changed in Jira during a dry run isn't noticed until the next run. Apply re-reads every value before it writes.
- Final counts appear only when the run is DONE, because duplicates are decided last.
- User rule: the one active account whose visible email is identical; if emails are hidden, a single match. Several matches give `AMBIGUOUS_USER`.
- Fields that belong to one team-managed project are listed as "not supported yet".

## ADR-011 — How apply and rollback stay safe (2026-12-20)
**Context:** building M4 raised four questions the spec left open.
- A run can stop after Jira made a change but before Salvage recorded it. A plain re-run would then report its own change as DRIFT, and a rollback would miss it.
- Jira "ignores" an edit with `notifyUsers=false` if the app lacks an admin permission (FORGE-NOTES V11), so a 204 may not mean the change was made.
- One bad field fails the whole edit of an issue.
- An issue property can hold a plain value where the mapping wants an object.

**Decision:**
1. **WRITING marker.** Cells are stored with their snapshot, status OK and code `WRITING`, before the first request. A resumed run compares such cells with Jira: new value → APPLIED, old value → write, anything else → DRIFT.
2. **Runs that stopped can be rolled back.** A rollback takes APPLIED and WRITING cells of any ended apply. A cell that already has its old value is NOOP, so a second rollback is harmless.
3. **Ask before editing quietly.** The app checks its own permission per project. Without it, edits notify watchers and the audit log gets a `RUN_WARNING`.
4. **Isolate refusals.** If Jira names the refused fields, only those are FAILED and the rest is sent again.
5. **Never replace a plain property value** with an object: FAILED `PROPERTY_NOT_OBJECT`.
6. **One file writes.** All changes to issues go through `adapters/jira/writes.ts`, used only by `runner/write-run.ts`. A test enforces it.

**Consequences:**
- An import can't be deleted while one of its runs is active.
- A 5xx that outlasts the retries stops the run instead of guessing. The admin starts a new dry run for the rest, or rolls back.
- A value someone typed by hand that equals the new value is DRIFT at apply time. It's theirs, so a rollback won't touch it.

## ADR-012 — Recipes have to produce files Salvage accepts (2026-12-20)
**Context:** comparing the recipe doc with the import code for M6 showed that some exports couldn't be imported.
- The recipes print dates as `2025-03-10 00:00:00`. SPEC §4 and the recipe doc let a date field use that format, but the code accepted only formats without a time.
- Salvage refuses a user map with an empty email, or with two emails for one name. One user without an email, or a reused username, would block the whole file.
- A field called "Order" gave the column alias `order`, which MySQL refuses.
- 05-SECURITY and the recipe doc allowed different characters in field names.

**Decision:**
1. A `date` transform accepts a format with a time and drops the time. A time zone offset stays forbidden, because it could change the day. The suggester matches such columns with date fields.
2. The user map recipe leaves out users without an email. A name that is one person's key and another person's username goes to the person with the key, because user fields hold keys.
3. Aliases that are reserved words in MySQL 8.4 get `_value`.
4. Field names follow the recipe doc, which also allows `(`, `)` and `/`. Quotes, semicolons and backslashes stay forbidden, and values are escaped as well.
5. The generator runs in the browser and in the agent's action from the same code. No resolver is needed.

**Consequences:**
- Field names with other characters, for example `Größe` or `R&D`, aren't accepted. The message says to generate the SQL with a similar name and correct it by hand.
- `npm run check:recipes` runs every recipe on temporary PostgreSQL and MySQL containers and feeds the results to the import code. It needs Docker, so it isn't part of `npm run check`.

## ADR-013 — Security review: what was fixed and what is accepted (2026-12-20)
**Context:** the M7 review went through T1–T11 of 05-SECURITY. It found no high-severity problem, two bugs, leftovers from M0 and wrong privacy claims.

**Decision:**
1. **Deleted means deleted.** A run whose import is gone clears the cells its last batch stored. The delete also clears cells twice, before and after it removes the runs.
2. **The background job throws only a code.** Forge writes the message of an unhandled error to the app logs, and a database error may quote a value.
3. **Removed:** the `hello` and `ping` endpoints and the Diagnostics section.
4. **Accepted: runs read and write as the app** (ADR-004). So an admin can see values from projects they can't open themselves. Only Jira admins can open Salvage, and the privacy policy says it.
5. **Accepted: 12 npm advisories in the admin page's packages.** They all come through `@forge/bridge` 7.4.0 (`prosemirror-view`, `css-what`, `glob` and what depends on them). None of that code is in the built page, checked by searching the build. npm's only complete fix is an older, incompatible `@forge/bridge`. Check again with every update.

**Consequences:**
- `npm audit` reports 0 problems for the app and 12 for the admin page.
- Personal data reporting wasn't built then. ADR-014 adds it.

## ADR-014 — Account reports and erasing closed accounts (2026-12-20)
**Context:** the form for the installation link asks whether the app stores personal data. Salvage does: emails in the user map, and names and account IDs in runs and in the audit trail. Every such app has to report those account IDs to Atlassian, by default every 7 days, and erase or refresh what Atlassian names. This isn't limited to Marketplace apps, as V46 first said.

**Decision:**
1. **A weekly `scheduledTrigger`** queues the check. It runs in the queue consumer with the concurrency key of the runs, so it starts only when no run is being worked on, and it gets retries. This replaces "No `scheduledTrigger` module" in ADR-008.
2. **New scope `report:personal-data`.** The report goes to Atlassian only, so there's still no egress.
3. **The age of an account** is the oldest time Salvage stored it. Nothing extra is saved, so a refreshed name is reported with its old age and may be refreshed again a week later. That's harmless.
4. **`updated`:** the stored names are read from Jira again.
5. **`closed`:** the account ID becomes `unknown` and the name "Closed account" in every table. The names that led to this account leave the uploaded file's mapped user columns, the column profile and the user map. The audit trail gets one line with the number of people.
6. **A rollback never guesses.** If the old value was an erased person, the cell is FAILED `ACCOUNT_CLOSED` and the field keeps its value. If Salvage had written an erased person, the cell is DRIFT.

**Consequences:**
- Other mentions in an uploaded file stay until the import is deleted, for example a name inside a note, or a column that isn't mapped to people. Salvage can't tell whose they are. The same goes for an import without a dry run. The privacy policy says so.
- The new scope makes this a major version. Existing installations have to accept it.
