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
