# 03 — Data model

## Mapping JSON (version 1)
This is validated with zod in `app/src/core/mapping/schema.ts`. The UI, the Rovo `save-draft-mapping` action and the runner all use this schema.

```json
{
  "version": 1,
  "locator": { "mode": "dcIssueId", "column": "issue_id", "lookup": "issueIdMap" },
  "emptyCell": "skip",
  "targets": [
    {
      "column": "risk_level",
      "target": { "kind": "field", "fieldId": "customfield_10050" },
      "transform": { "type": "option", "caseInsensitive": true, "optionMap": { "Critical": "Severe" } }
    },
    {
      "column": "owner",
      "target": { "kind": "field", "fieldId": "customfield_10051" },
      "transform": { "type": "user", "lookup": "userMap" }
    },
    {
      "column": "review_date",
      "target": { "kind": "field", "fieldId": "customfield_10052" },
      "transform": { "type": "date", "format": "dd/MM/yyyy" }
    },
    {
      "column": "score",
      "target": { "kind": "field", "fieldId": "customfield_10053" },
      "transform": { "type": "number" }
    },
    {
      "column": "parent_risk_id",
      "target": { "kind": "property", "propertyKey": "salvage.riskRegister", "path": "parentRisk", "mode": "merge" },
      "transform": { "type": "issueRef", "lookup": "issueIdMap" }
    },
    {
      "column": null,
      "target": { "kind": "property", "propertyKey": "salvage.riskRegister", "path": "migratedFrom", "mode": "merge" },
      "transform": { "type": "constant", "value": "Risk Register DC 4.2" }
    }
  ]
}
```

**Validation rules:**
- `column` must exist in the job's header, or be `null` for `constant`.
- A column can map to more than one target, but each target can appear only once.
- `fieldId` must exist on the site and its schema must be one of the supported types in SPEC §3. Each transform `type` must be compatible with the field type; there's a compatibility table in `core/mapping/compat.ts`.
- `propertyKey` must match `^[a-zA-Z0-9._-]{1,255}$`, and `path` must match `^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+){0,4}$`.
- The `lookup` names must refer to lookup maps loaded on the job.
- A mapping can use at most 5 different property keys (bulk fetch limit, FORGE-NOTES V9).
- Two targets on one property can't overlap: neither may write the whole value, and neither path may contain the other.
- **Hash:** `mappingHash` = sha256 of the canonical JSON (sorted keys). It's stored on every run.

## Lookup maps
Uploaded as CSVs with a fixed header:

| Kind | Header | Notes |
|---|---|---|
| `issueIdMap` | `dc_issue_id,issue_key` | From recipe `issueIdMap`. Keys get checked in the dry run. |
| `userMap` | `dc_user,email` | `dc_user` is a username or user key. From recipe `userMap`. |
| `optionMap` | n/a | Inline in the mapping (`optionMap`). Usually small. |

## Forge SQL tables (as built through M4)
These follow Forge SQL rules: no foreign keys and one statement per query. The `migrationRunner` applies the migrations. Check FORGE-NOTES for the exact API.

```sql
CREATE TABLE IF NOT EXISTS jobs (
  id VARCHAR(36) PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  status VARCHAR(32) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_sha256 CHAR(64) NOT NULL,
  header_json TEXT NOT NULL,
  row_count INT NOT NULL,
  profile_json MEDIUMTEXT NULL,
  mapping_json MEDIUMTEXT NULL,
  mapping_hash CHAR(64) NULL,
  mapping_state VARCHAR(16) NULL,        -- DRAFT | APPROVED
  mapping_source VARCHAR(16) NULL,       -- ui | rovo
  created_by VARCHAR(128) NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS source_rows (
  job_id VARCHAR(36) NOT NULL,
  row_no INT NOT NULL,
  data_json TEXT NOT NULL,               -- array of cell strings, header order
  PRIMARY KEY (job_id, row_no)
);

CREATE TABLE IF NOT EXISTS lookups (
  job_id VARCHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,             -- issueIdMap | userMap
  from_value VARCHAR(255) NOT NULL,
  to_value VARCHAR(255) NOT NULL,
  PRIMARY KEY (job_id, kind, from_value)
);

CREATE TABLE IF NOT EXISTS mapping_versions (   -- every approved mapping (ADR-010)
  job_id VARCHAR(36) NOT NULL,
  mapping_hash CHAR(64) NOT NULL,
  mapping_json MEDIUMTEXT NOT NULL,
  approved_by VARCHAR(128) NOT NULL,
  approved_at DATETIME NOT NULL,
  PRIMARY KEY (job_id, mapping_hash)
);

CREATE TABLE IF NOT EXISTS runs (
  id VARCHAR(36) PRIMARY KEY,
  job_id VARCHAR(36) NOT NULL,
  kind VARCHAR(16) NOT NULL,             -- DRY_RUN | APPLY | ROLLBACK
  parent_run_id VARCHAR(36) NULL,        -- APPLY -> DRY_RUN, ROLLBACK -> APPLY
  status VARCHAR(16) NOT NULL,           -- QUEUED | RUNNING | DONE | FAILED | CANCELLED
  mapping_hash CHAR(64) NOT NULL,
  file_sha256 CHAR(64) NOT NULL,
  fields_json MEDIUMTEXT NOT NULL,       -- mapped fields, contexts and options when the run started
  row_count INT NOT NULL,
  cursor_row INT NOT NULL DEFAULT 0,     -- resume point
  counts_json TEXT NULL,                 -- set when the run is DONE
  error_code VARCHAR(64) NULL,           -- why a run FAILED
  started_by VARCHAR(128) NOT NULL,
  started_at DATETIME NOT NULL,
  finished_at DATETIME NULL,
  INDEX idx_runs_job (job_id, started_at)
);

CREATE TABLE IF NOT EXISTS cells (
  run_id VARCHAR(36) NOT NULL,
  row_no INT NOT NULL,
  target_idx INT NOT NULL,
  issue_id VARCHAR(32) NULL,
  issue_key VARCHAR(255) NULL,
  status VARCHAR(16) NOT NULL,
  code VARCHAR(48) NULL,
  detail VARCHAR(300) NULL,              -- no raw cell values longer than 50 chars
  before_json MEDIUMTEXT NULL,           -- write form
  after_json MEDIUMTEXT NULL,            -- write form
  before_text VARCHAR(255) NULL,         -- short text for the table and the plan CSV
  after_text VARCHAR(255) NULL,
  after_hash CHAR(64) NULL,              -- finds duplicates without reading the values back
  PRIMARY KEY (run_id, row_no, target_idx),
  INDEX idx_cells_status (run_id, status, code),
  INDEX idx_cells_issue (run_id, issue_id, target_idx)
);

CREATE TABLE IF NOT EXISTS audit (
  id VARCHAR(36) PRIMARY KEY,
  at DATETIME NOT NULL,
  actor VARCHAR(128) NOT NULL,           -- accountId
  action VARCHAR(48) NOT NULL,           -- JOB_CREATED | MAPPING_SAVED | MAPPING_APPROVED | RUN_STARTED | RUN_FINISHED | RUN_CANCELLED | RUN_WARNING | JOB_DELETED | ...
  job_id VARCHAR(36) NULL,
  run_id VARCHAR(36) NULL,
  details_json TEXT NULL                 -- counts, hashes, source=ui|rovo; never cell values
);
```

**Things to check in M0 and record in FORGE-NOTES:**
- Forge SQL row-size and request-size limits. The request limit is 1 MiB, so batch INSERTs under it.
- `MEDIUMTEXT` support.
- `INDEX` inside `CREATE TABLE`.
- `BOOLEAN`.

## Status codes (cells)
| Status | Meaning |
|---|---|
| OK | Will change (dry run) |
| NOOP | Already equal, or `DUPLICATE_SAME` |
| SKIP | Empty cell with `emptyCell: skip` |
| ERROR | Can't apply; `code` says why |
| CONFLICT | Duplicate rows disagree |
| DRIFT | The value changed between dry run and apply, or between apply and rollback |
| APPLIED / FAILED | Apply result |
| ROLLED_BACK | Rollback result |

**Error codes:**
- Locating the issue: `NOT_IN_ID_MAP`, `ISSUE_NOT_FOUND`.
- Field: `FIELD_NOT_IN_CONTEXT`.
- Value: `UNKNOWN_OPTION`, `OPTION_DISABLED`, `UNKNOWN_USER`, `AMBIGUOUS_USER`, `BAD_DATE`, `BAD_NUMBER`, `BAD_BOOLEAN`, `BAD_JSON`, `BAD_URL`, `BAD_LABEL`, `TOO_LONG`.
- Duplicates: `DUPLICATE_DIFFERENT`.
- Writing: `JIRA_REJECTED`, `PROPERTY_NOT_OBJECT`, `ACCOUNT_CLOSED` (the person was erased, ADR-014), `ISSUE_NOT_FOUND`. `RATE_LIMITED_GAVE_UP` is a run error, not a cell code.
- Drift: `CHANGED_AFTER_DRY_RUN`, `CHANGED_AFTER_APPLY`.
- `WRITING`: an OK cell of an apply or rollback that was sent to Jira without a recorded answer yet (ADR-011).
