# 04 — Architecture

## Repo layout
```
app/
  manifest.yml
  package.json
  tsconfig.json
  vitest.config.ts
  src/
    core/                      # pure, no @forge imports, 100% unit-tested
      csv/profile.ts           # column profiling + type inference
      mapping/schema.ts        # zod schema (03-DATA-MODEL)
      mapping/compat.ts        # field type <-> transform compatibility
      mapping/suggest.ts       # deterministic suggester (no LLM)
      mapping/validate.ts      # semantic validation against site fields + header
      fields/field.ts          # supported field kinds, which context applies to an issue
      locate/locator.ts        # row -> issue reference
      transform/transform.ts   # every transform (dates and ADF in their own files)
      plan/plan.ts             # cell status and NOOP comparison for a batch
      plan/duplicates.ts       # verdict for rows that target the same cell (ADR-010)
      plan/normalize.ts        # Jira read form -> write form
      apply/drift.ts           # drift rules for apply and rollback
      apply/issue-writes.ts    # decides every cell of one issue, groups the rest into requests
      apply/property-write.ts  # merge into or remove from an issue property
      mapping/issue-text.ts    # mapping problems in plain words, for the admin page and the agent
      recipes/params.ts        # recipe inputs and their checks (05-SECURITY T7)
      recipes/build.ts         # writes the SQL for PostgreSQL and MySQL
      recipes/describe.ts      # names, next steps and export tips, for the tab and the agent
      rovo/inputs.ts           # zod schemas for action inputs
      rovo/replies.ts          # what each action answers, under 8 KB
      rovo/fit.ts              # shortens a reply until it fits
      redact.ts                # truncate/redact for logs, details and Rovo output
    adapters/
      jira/client.ts           # requestJira wrapper: retries, 429, Retry-After, concurrency 3
      jira/fields.ts           # list fields, options, contexts
      jira/issues.ts           # bulk fetch (read-only)
      jira/writes.ts           # the only file that changes issues: edit, set/delete property (ADR-011)
      jira/users.ts            # email -> accountId lookup; names for the Audit tab
      jira/permissions.ts      # assertAdmin(asUser)
      atlassian/privacy.ts     # reports stored account IDs to Atlassian (ADR-014)
      store/migrations.ts      # Forge SQL migrations: MIGRATIONS list, runMigrations() (consumer only), schemaReady() (ADR-007)
      store/repos.ts           # jobs, rows, lookups, audit
      store/mapping-repo.ts    # draft and approved mappings
      store/run-repo.ts        # runs and cells
      store/privacy-repo.ts    # finds and erases people in every table
    services/                  # work the admin page and the agent share, so both follow the same rules
      mapping.ts               # suggest, check, save a draft (never approve)
      dry-run.ts               # the only way for the agent to start a run
      launch.ts                # stores and queues a run of any kind; rovo/ may not import it
      report.ts, jobs.ts, failure.ts
    resolvers/index.ts         # Custom UI bridge (@forge/resolver)
    resolvers/{jobs,mapping,runs,audit}.ts  # one file per area
    runner/queue.ts            # push run work items
    runner/run.ts              # one run of any kind, batch by batch: progress, cancel, hand-over
    runner/dry-run.ts          # what a dry-run batch does
    runner/write-run.ts        # what an apply or rollback batch does
    runner/privacy.ts          # weekly account check: report, refresh names, erase closed accounts (ADR-014)
    runner/consumer.ts         # queue consumer: migrate | run (dry run, apply, rollback) | privacy
    runner/lifecycle.ts        # install/upgrade trigger -> push a migrate event (ADR-007)
    runner/privacy-schedule.ts # weekly trigger -> push a privacy event
    rovo/actions.ts            # one exported handler per action
    rovo/failure-text.ts       # failures as sentences the agent can pass on
  resources/agent/prompt.md    # agent prompt, referenced as resource:agent-prompt;prompt.md (outside src/:
                               # a resource directory is uploaded as static files)
  static/admin/                # Custom UI (Vite + React + Atlaskit + papaparse), built with base './'
  test/                        # vitest, fixtures copied from /fixtures
scripts/
  seed-demo.ts                 # laptop-only: creates demo project/fields/issues via REST + API token
docs/ fixtures/
```

## Manifest sketch
Every key and property marked `# verify` must be checked with forge-docs and `forge lint` in M0. Don't copy this sketch blindly.

```yaml
app:
  id: ari:cloud:ecosystem::app/<generated>
  runtime:
    name: nodejs24.x                    # verified V1: recommended runtime
modules:
  jira:adminPage:
    - key: salvage-admin
      title: Salvage
      resource: admin-ui
      resolver:
        function: ui-resolver
  rovo:agent:
    - key: salvage-assistant
      name: Salvage Assistant           # max 30 chars
      description: Helps Jira admins map retired Data Center app exports to Jira Cloud fields and explains dry-run results. Cannot change issues.
      prompt: resource:agent-prompt;prompt.md   # verified V5
      conversationStarters:              # verified V5
        - Map my latest import to Jira fields
        - Why did rows fail in my last dry run?
        - Write the SQL to export a custom field from Data Center
      actions:
        - list-imports
        - get-import-profile
        - list-jira-fields
        - get-field-options
        - save-draft-mapping
        - run-dry-run
        - get-dry-run-report
        - generate-export-sql
  action:
    - key: list-imports
      name: List imports
      function: act-list-imports
      actionVerb: GET
      description: Lists recent Salvage imports with status, row counts and the latest run summary.
      inputs: {}                        # verify empty inputs are allowed
    # ... one entry per action (see "Rovo actions" below)
  consumer:
    - key: salvage-runner
      queue: salvage-runs
      function: runner                  # verified V4 (@forge/events v2)
  trigger:                              # ADR-007: migrations on install / major upgrade
    - key: salvage-lifecycle
      function: on-lifecycle
      events:
        - avi:forge:installed:app
        - avi:forge:upgraded:app
  scheduledTrigger:                     # ADR-014: weekly account check
    - key: salvage-privacy
      function: on-privacy-schedule
      interval: week
  sql:                                  # verified V3a (adding it is a major version)
    - key: main
      engine: mysql
  function:
    - key: ui-resolver
      handler: resolvers/index.handler
    - key: runner
      handler: runner/consumer.handler
      timeoutSeconds: 900               # allowed only for consumer/scheduled-only functions
    - key: on-lifecycle
      handler: runner/lifecycle.handler
    - key: on-privacy-schedule
      handler: runner/privacy-schedule.handler
    - key: act-list-imports
      handler: rovo/actions.listImports
    # ... one function per action
resources:
  - key: admin-ui
    path: static/admin/dist
  - key: agent-prompt
    path: resources/agent
permissions:
  scopes:                               # minimise; verify each with forge lint
    - read:jira-work
    - write:jira-work
    - read:jira-user
    - read:field:jira                   # field contexts and options, read-only (V10)
    - read:custom-field-contextual-configuration:jira
    - read:field.option:jira
    - report:personal-data              # account reports (ADR-014)
```

## Rovo actions
All inputs are strings, except one yes/no setting. Every output is a short JSON string, under 8 KB, with values truncated by `redact.ts`.

| Key | Verb | Inputs | Output | Writes? |
|---|---|---|---|---|
| list-imports | GET | — | jobs: id, name, status, rows, mapping_state, last run counts | no |
| get-import-profile | GET | jobId | columns with inferred type, empty rows, distinct count, up to 5 common values and 5 samples (≤50 chars, emails masked); entries in each lookup map; the saved mapping, or a suggested one to start from | no |
| list-jira-fields | GET | search? | id, name, schema type, supported?: bool | no |
| get-field-options | GET | fieldId | option values (max 200) | no |
| save-draft-mapping | UPDATE | jobId, mappingJson | validation result + where to approve it, in words (Jira settings > Apps > Salvage) | **DRAFT mapping only** |
| run-dry-run | TRIGGER | jobId | runId, or the reason it can't start (needs an APPROVED mapping) | **read-only run** |
| get-dry-run-report | GET | jobId? or runId? | counts, top error groups with a fix and up to 3 examples each. Without inputs: the newest dry run | no |
| generate-export-sql | GET | recipe, database, and fieldNames?, projectKeys?, keyRenames?, pluginKey?, propertyKey?, includeInactiveUsers? | SQL text, what to do with the result, export tips | no |

**How rule 2 is enforced** (`test/write-access.test.ts`, which reads the source files):
- `rovo/actions.ts` doesn't load the file that writes to Jira, the apply and rollback runner, or any resolver, directly or through other files.
- Only `resolvers/mapping.ts` calls `approve()`.
- Only `resolvers/runs.ts` and `services/dry-run.ts` can launch a run, and the second one launches dry runs only.

**Long lists:** a reply over 8 KB loses examples first, then items from the end of the list, and says how many there are in total.

`run-dry-run` needs an APPROVED mapping. So the agent can draft a mapping, but a human must approve it before the agent can trigger the read-only dry run.

## Main flows
**Schema migrations** (ADR-007)
1. On install or a major upgrade, `on-lifecycle` pushes `{kind: "migrate"}` with `concurrency: {key: "salvage-migrate", limit: 1}`.
2. Every resolver and action starts with `assertAdmin()`, then `schemaReady()`. If the schema is incomplete, it pushes the same migrate event and returns `{schemaReady: false}`. The admin page shows "Setting up storage…" and retries.
3. The consumer runs `migrationRunner.run()`, retrying for up to 60 s. It's the only caller of `run()`.

**Upload**
1. The UI parses the file and hashes it.
2. It calls `createJob`, then `appendRows` for each chunk, then `finishUpload`.
3. The server profiles the job: in-process for small files, or through the queue past 5,000 rows.

**Dry run**
1. `startRun(DRY_RUN)` checks the approved mapping still fits, reads the mapped fields as the admin and stores them with the run (ADR-010). Then it pushes one `{kind: "run", runId}` event with `concurrency: {key: "salvage-run", limit: 1}` and writes an audit line.
2. The consumer works through batches of 500 rows, in order from `cursor_row`. For each batch it:
   - Loads the rows, lookups and mapping.
   - Locates issues, via the ID map and then a bulk fetch with the target fields and properties.
   - Transforms the cells, plans them (NOOP, OK, ERROR…) and writes the cells.
   - Moves `cursor_row` forward once the cells are stored, so a repeated event continues where the last one stopped.
3. After 10 minutes it pushes a new event and stops. If Jira rate-limits it for long, it asks the queue to retry later.
4. After the last batch it resolves duplicates, stores the counts and sets DONE.

**Apply**
1. `startRun(APPLY)` needs `confirmed: true` and a DONE dry run with the approved `mapping_hash` and the same `file_sha256`.
2. The consumer, for each batch of 25 issues with OK cells in the dry run:
   - Re-reads the values; drifted cells get DRIFT.
   - Stores the cells in the apply run with the value read just now as `before_json`, marked `WRITING` (ADR-011).
   - Sends the PUT for fields, then the properties.
   - Marks cells APPLIED or FAILED.

**Rollback**
- The mirror of apply, using `after_json` for drift detection and `before_json` as the value to write. Works on any apply run that has ended, including FAILED and CANCELLED ones.

**Progress:** the UI polls `getRun(runId)` every 2 seconds. Forge Realtime is a "could", not v1.

## Key decisions
These are in `DECISIONS.md`:
- ADR-001: Custom UI instead of UI Kit for the admin page (file handling).
- ADR-002: Forge SQL instead of KVS/Custom Entities (joins, counts, 20k rows).
- ADR-003: The Rovo agent can only draft; humans approve and apply.
- ADR-004: asApp for writes, with the actor recorded in the audit log.
- ADR-005: No LLM inside the app (Runs on Atlassian, cost, judges' sites).
- ADR-006: An empty cell means "leave unchanged" by default.
- ADR-007: Migrations run in the queue consumer: an install/upgrade trigger plus a schemaReady check in every resolver, with concurrency key `salvage-migrate` limited to 1.
- ADR-008: Scope cuts for the deadline.
- ADR-009: The browser computes the column profile.
- ADR-010: How mapping and the dry run work (suggester rule, duplicates over the whole run, stored field details, mapping versions).
- ADR-011: How apply and rollback stay safe (WRITING marker, rollback of stopped runs, quiet edits, one write file).
- ADR-012: Recipes have to produce files Salvage accepts (dates with a time, user map rules, reserved words).
- ADR-013: Security review: what was fixed and what is accepted.
- ADR-014: Account reports and erasing closed accounts.
