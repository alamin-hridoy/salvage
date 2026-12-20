# 02 — Specification

## 1. Surfaces
| Surface | Module | Who |
|---|---|---|
| Admin page "Salvage" | `jira:adminPage` (Custom UI) | Jira admins |
| Rovo agent "Salvage Assistant" | `rovo:agent` + `action` modules | Jira admins, in Rovo Chat |
| Background runner | `consumer` + `function` (timeoutSeconds 900) | System |

The admin page has four tabs: **Imports · Recipes · Runs · Audit**. Lookup maps belong to an import, so they're uploaded there.

## 2. Imports (job lifecycle)
`NEW → PROFILED → MAPPED(DRAFT) → MAPPED(APPROVED) → DRY_RUN_DONE → APPLIED → (ROLLED_BACK)`

1. **New import.**
   - The admin picks a CSV, delimiter (auto-detect, overridable) and encoding (UTF-8 only in v1; reject others with a message).
   - The browser parses it with papaparse. Limits: **20,000 rows**, **50 columns** and a **25 MB** file, with a clear error past any of them (25 MB added 2026-12-11, ADR-009).
   - The browser computes the SHA-256 of the file bytes.
   - Rows go to the resolver in chunks of at most 400 KB. Each chunk is stored with its row number.
2. **Profile.** Computed in the browser by `core/csv/profile.ts`; the server re-validates and re-truncates it before storing (ADR-009). For each column:
   - Inferred type: `empty | integer | decimal | date | datetime | boolean | issueKey | dcIssueId | email | username-like | text`.
   - Null rate, distinct count, top 5 values and 5 samples, each truncated to 50 characters.
3. **Locator.** Pick one:
   - `issueKey`: a column holds Cloud issue keys.
   - `dcIssueId`: a column holds Data Center numeric issue IDs, translated through an **issue ID map** (lookup map kind `issueIdMap`).
   - `externalIssueId`: a column matches the "External issue ID" custom field that CSV import creates. Shown only if that field exists.
4. **Mapping.** Each source column maps to one target, or is ignored. Each target has a transform (§4). The mapping is saved as DRAFT, by the UI or by Rovo. **Only an admin clicking "Approve mapping" makes it APPROVED.** Any edit after approval sets it back to DRAFT.
   - **Suggest** fills in targets without an LLM: a close name match (Jaro-Winkler 0.88 or more), or all the column's words in exactly one compatible field name. Ties are left to the admin (ADR-010).
5. **Dry run.** Allowed only with an APPROVED mapping (§5).
6. **Apply.** Allowed only after a dry run of that exact mapping version and file hash (§6).
7. **Rollback.** Allowed for an APPLY run (§7).
8. **Delete job.** Removes the source rows, plans and snapshots, and keeps a one-line audit entry (counts and hash only).
9. **Load demo data.** A button on the Imports tab creates a job from the bundled fixture files (`fixtures/`, copied into the app at build time). It loads the rows and both lookup maps, replacing `{{ADMIN_EMAIL}}` in the user map with the current admin's own email from `GET /rest/api/3/myself` (asUser). It doesn't create Jira fields; the seed script does that. This is for judges and the video.

## 3. Targets supported in v1
| Target | Jira field types | Write form |
|---|---|---|
| Text (single line) | `string` system or custom textfield | `"value"` |
| Paragraph (rich text) | textarea | ADF doc with paragraphs, one per `\n\n` |
| Number | `number` | `123.4` |
| Date | `date` | `"yyyy-MM-dd"` |
| Date-time | `datetime` | ISO 8601 with offset |
| Select (single) | `option` | `{ "id": "<optionId>" }` |
| Select (multi) | `array<option>` | `[{ "id": "…" }]`; the source splits on a delimiter |
| Labels | `labels` | `["a","b"]`; adds or replaces per mapping (`labelsMode: add|replace`) |
| User (single) | `user` | `{ "accountId": "…" }` |
| User (multi) | `array<user>` | `[{ "accountId": "…" }]` |
| URL | url custom field | `"https://…"` (validated) |
| **Issue property** | — | Property key plus an optional dot path. JSON value; `merge` (default) or `replace` |

**Out of v1:** cascading select, components, versions, sprint, parent/links, attachments, comments, worklogs, and anything JSM-specific. The UI lists these fields as "not supported yet".

## 4. Transforms
Every transform is a pure function `(raw: string, ctx) → { ok: value } | { error: code, detail }`. Each first trims, unless `trim: false`.
- `text`: optional `maxLength`. Over the limit gives ERROR `TOO_LONG`; values are never truncated silently.
- `number`: decimal separator `.` or `,`. Thousands separators are removed only if `thousands` is set.
- `date`, `datetime`: explicit `format` (for example `dd/MM/yyyy` or `yyyy-MM-dd HH:mm:ss`) and `timezone` for datetimes. A `date` format may include a time, which is dropped, but no offset (ADR-012). A wrong date (31/02) gives ERROR `BAD_DATE`.
- `option`: matches the new field's option values (case-insensitive by default). An optional `optionMap {old: new}` is applied first. Unknown values give ERROR `UNKNOWN_OPTION`. Disabled options give ERROR `OPTION_DISABLED`.
- `multiOption`: `delimiter` (default `;`), then `option` on each part.
- `labels`: splits on `delimiter` (default `;`). A label with a space gives ERROR `BAD_LABEL`.
- `url`: must start with `http://` or `https://`. Anything else gives `BAD_URL`.
- `user`: the source is a username, user key or email.
  - Via the `userMap` lookup (`username,email`), then the email is resolved to an accountId with Jira user search.
  - Picks the one active account whose visible email is identical. If emails are hidden, a single match counts.
  - No active match gives `UNKNOWN_USER`. Several give `AMBIGUOUS_USER`. Jira search returns active accounts only, so an inactive user is `UNKNOWN_USER`.
- `issueRef`: turns a Data Center issue ID or key into a Cloud key, via `issueIdMap`. Used for property values that point at other issues.
- `boolean`: true/false, yes/no, 1/0, y/n. Anything else gives `BAD_BOOLEAN`.
- `json`: the cell holds JSON, for property targets. Invalid JSON gives `BAD_JSON`.
- `constant`: ignores the cell and writes a fixed value. Useful for "migratedFrom" markers on properties.

**Empty cells:** with `emptyCell: "skip"` (the default), the cell gets status SKIP. With `"clear"`, the field is set to null and the property path is removed.

## 5. Dry run
Runs in the background queue. For each row:
1. **Locate the issue.**
   - Missing map entry gives ERROR `NOT_IN_ID_MAP`.
   - An issue that doesn't exist or isn't visible gives ERROR `ISSUE_NOT_FOUND`.
2. **Detect duplicates**, once over the whole run after the last batch (ADR-010). Several rows for the same (issue, target):
   - Identical values: keep one and mark the others NOOP with code `DUPLICATE_SAME`.
   - Different values: every cell becomes CONFLICT `DUPLICATE_DIFFERENT`. Nothing is written for that issue+target until the admin removes the duplicates.
3. **Transform** each mapped cell (§4).
4. **Check the field applies** to the issue's project and issue type, using field contexts. If the project's own context doesn't cover the issue type, Jira uses the global context, and so does Salvage (FORGE-NOTES V47).
   - Not applicable gives ERROR `FIELD_NOT_IN_CONTEXT`.
   - A field that isn't on the screen is **not** an error. Since Oct 2025 the edit API doesn't need fields on screens; check FORGE-NOTES.
5. **Read the current value** with bulk fetch, up to 100 issues per call, and normalise it to write form. If it equals the new value, the cell is NOOP.
6. Otherwise the cell is OK, with `before` and `after` stored.

The report shows:
- Counts by status and by error code.
- The top 20 error groups, each with 3 example rows (row number, issue key, short reason).
- A filterable table.
- "Download plan CSV".

The same counts go to the Rovo action `get-dry-run-report`.

The admin can cancel a dry run. It stops after the current batch.

## 6. Apply
- **Before starting**, the admin confirms in a modal:
  - "Apply N changes to M issues. K cells will be skipped (errors/conflicts)."
  - A checkbox: "I have a backup / this is a test site".
  - Optional **strict mode:** refuse to start if any ERROR or CONFLICT exists.
- **Batching:** cells are grouped by issue, then written in batches of 25 issues.
- **Per issue:**
  1. Re-read the target values. A value that differs from the dry run's `before` gets DRIFT and is skipped.
  2. Store a snapshot of the actual `before`.
  3. Write all field targets in one `PUT /rest/api/3/issue/{id}?notifyUsers=false`. Then write property targets.
  4. Mark the cell APPLIED or FAILED, with the HTTP status and the Jira error message, redacted to 200 characters.
- **Progress:** stored per batch. The UI polls every 2 seconds and shows a progress bar and live counts.
- **If interrupted,** the run resumes from the last finished batch, because every batch is idempotent.
- **Notifications:** `notifyUsers=false` so watchers aren't emailed. If Jira refuses, fall back to notifying and say so in the run log.

## 7. Rollback
- Available for an APPLY run, for all its cells or only FAILED/APPLIED ones.
- **Per applied cell:**
  - Re-read the value. If it still equals `after`, write `before` back and mark ROLLED_BACK.
  - Otherwise mark DRIFT and skip. Never overwrite changes people made after the import.
- **Properties:** if `before` was absent, remove the path, or delete the property if it becomes empty.
- Rollback is itself a run, with its own audit entry. You can't roll back a rollback; apply again instead.

## 8. Recipes (Data Center export SQL)
See `docs/08-DC-EXPORT-RECIPES.md`.
- **Inputs:**
  - Dialect: PostgreSQL or MySQL. SQL Server and Oracle were cut (ADR-008).
  - Recipe kind.
  - Parameters: field name or custom field type key, project keys, property key.
- **Output:** read-only SQL. The UI shows a copy button and a warning to run it against a replica or read-only user.
- **Recipe kinds:**
  - `appFieldDiscovery`
  - `customFieldValuesWide` (select options resolved to labels)
  - `issueIdMap`
  - `userMap`
  - `entityProperties`
  - `aoTableDiscovery`
- The generator is pure and snapshot-tested. Inputs are validated against identifier regexes (no injection into the admin's own database).

## 9. Non-functional
- **Scale target for v1:** 20,000 rows × 10 mapped columns on one site.
  - Dry run in under 10 minutes.
  - Apply in under 60 minutes, rate-limit permitting. Show an estimate.
- **Permissions:** every resolver and action checks ADMINISTER via `/rest/api/3/mypermissions` (asUser).
- **Data retention:** source rows, plans and snapshots stay until an admin deletes the import ("Delete" on the Imports tab) or uninstalls the app. Audit lines stay until the uninstall. The 30-day auto-purge was cut (ADR-008). The exception: a weekly check erases people whose Atlassian account was closed (ADR-014).
- **Accessibility:** use Atlaskit components with keyboard navigation, and label every control.

## 10. Cut lines (if behind schedule, cut in this order)
**All six were applied on 2026-12-11 (ADR-008).** They stay listed as "after the hackathon" work.
1. `rovo:mcp`. A manifest addition. Keep it if it already works.
2. Oracle and SQL Server recipe dialects. Keep PostgreSQL and MySQL.
3. `externalIssueId` locator.
4. Multi-user and multi-select transforms.
5. 30-day auto-purge. Keep the manual delete.
6. Strict mode.

**Never cut:** dry run, snapshots plus rollback, ADMINISTER checks, the issue-ID-map locator, the option map, the user map, the Rovo agent (draft mapping and error explanation), and the video.
