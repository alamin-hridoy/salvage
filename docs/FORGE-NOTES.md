# FORGE-NOTES — verified facts and open checks

**Rule:** only rows in "Verified" may be relied on. Rows move from "To verify" to "Verified" with the URL and date, or get corrected.

## Verified (Dec 5, 2026, from Atlassian docs and community posts)
| Fact | Source |
|---|---|
| Front-end invoke request payload limit is **500 KB**; response 5 MB; general invocation payload 5 MB | developer.atlassian.com/platform/forge/limits-invocation/ |
| Normal functions time out at **25 s**. Functions referenced **only** by consumer or scheduled-trigger modules can set `timeoutSeconds` up to **900**; the default there is 55 s. | limits-invocation; use-a-long-running-function |
| A function used by a consumer **and** another module gets the lowest max timeout (25 s) | community thread "Support required for implementing a long-running function…" |
| Async events: max 50 events per push request, 200 KB combined payload, 500 events per minute per installation. Long-running consumers (>55 s): **100 KB per event**, retryData 4 KB. Delay up to 15 min. | limits-async-events; async-events-api |
| Forge SQL: one database per installation, MySQL-compatible (TiDB), **no foreign keys**, one statement per query. Per query: 16 MiB memory, **1 MiB request**. Total stored data 1 GiB per install (production). | storage-reference/sql; limits-sql |
| KVS value size 240 KiB (community, Nov 2025) | community "Can we talk about Forge platform quotas and limits?" |
| Forge Object Store and UI Kit FilePicker/FileCard are in **Preview**. We don't use them (ADR-001). | ui-kit/hooks/use-object-store; storage-reference/object-store |
| `rovo:agent`: `name` max 30 characters; has `prompt` and `actions` | manifest-reference/modules/rovo-agent |
| `action` module: mandatory `key`, `name`, `function`, `actionVerb`, `description`, `inputs`. Shared by Rovo and Automation. | manifest-reference/modules/rovo-action; automation-action |
| `rovo:mcp` exposes existing `action` modules as tools: `tools: [actionKey…]` | manifest-reference/modules/rovo-mcp; RFC-134 |
| Community tip: Rovo is sometimes reluctant to invoke `CREATE` actions; GET works more reliably | community "Rovo agent doesn't want to invoke CREATE action" |
| Free developer sites **don't show Rovo Chat**. Use `forge site provision` for a demo site (enterprise editions incl. Rovo, **90 days**) and `forge install --demo-site` | provision-a-demo-development-site; community codegeist-2026 threads |
| `overrideScreenSecurity`: since **Oct 2025** the issue create/edit APIs don't need fields on screen; from **Jan 2026** the flag has no effect. **Don't use it.** | community "Deprecation of override screen security" |
| Bulk edit `POST /rest/api/3/bulk/issues/fields` applies the **same** value to every issue in the batch, so it's unusable for per-issue values. We use per-issue `PUT /rest/api/3/issue/{id}`. | JRACLOUD-98587; RFC-145 |
| `POST /rest/api/3/issue/properties/multi` sets **different** property values per issue. It's async (303 + Location task), max 10 properties per issue. v1 uses per-issue PUT; `multi` is an optimisation. | REST v3 issue properties; RFC-145 |
| Native CSV import updates existing issues only via admin External System Import with the Issue Key mapped; it needs a Summary column | Atlassian CSV import docs + community answers |
| User search by email: `GET /rest/api/3/user/search?query=<email>`, one email per call, active users only. `read:jira-user` gives emails only where profile visibility allows. The `Get user email` APIs need `read:email-address:jira` and asApp. We don't need email *reads*, only search by email. | profile-visibility; community threads |
| Forge MCP docs server: `https://mcp.atlassian.com/v1/forge/mcp` (http, no auth) | ai-development-toolkit/forge-mcp |
| Codegeist rules (see 07-CODEGEIST) | codegeist2026.devpost.com/rules |

## To verify in M0 (or the milestone that first needs it)
| # | Question | How | Status |
|---|---|---|---|
| V1 | Current Node runtime name for `app.runtime.name` | forge-docs MCP + `forge lint` | open |
| V2 | `jira:adminPage` with a Custom UI `resource` + `resolver` | forge-docs; deploy a hello page | open |
| V3 | Forge SQL manifest declaration (`modules.sql` with `engine: mysql`?), `@forge/sql` API (`sql.prepare().bindParams().execute()`?), `migrationRunner` usage, `MEDIUMTEXT`, inline `INDEX`, `BOOLEAN` | forge-docs + a spike migration | open |
| V4 | Consumer manifest shape for `@forge/events` v2: `function:` vs `resolver: {function, method}` | forge-docs async-events-api-version-2-upgrade | open |
| V5 | `rovo:agent` prompt as a file reference, and the `conversationStarters` property name | forge-docs rovo-agent | open |
| V6 | Valid `actionVerb` values (GET, CREATE, UPDATE, DELETE, TRIGGER?). Empty `inputs: {}` allowed? Input types allowed. | forge-docs rovo-action | open |
| V7 | Do actions receive the invoking user's accountId, and is `api.asUser()` usable inside actions (for `assertAdmin`)? | forge-docs + spike | open |
| V8 | Is `api.asUser()` usable inside a queue consumer? (ADR-004 assumes asApp, so this is only informational.) | forge-docs | open |
| V9 | Bulk read: `POST /rest/api/3/issue/bulkfetch` (max 100, fields + properties params?). Fallback: `/rest/api/3/search/jql` with `fields` and `properties` | REST v3 docs | open |
| V10 | Field context APIs: `/rest/api/3/field/{fieldId}/context`, `/context/projectmapping`, `/context/issuetypemapping` — scopes needed (classic `manage:jira-configuration` vs granular) and asApp access | REST v3 docs | open |
| V11 | `notifyUsers=false` on issue edit as an app (asApp): allowed? | REST v3 issue edit docs | open |
| V12 | Option listing for a field context: `/rest/api/3/field/{fieldId}/context/{contextId}/option` (paging, disabled flag) | REST v3 docs | open |
| V13 | ADF requirement for textarea custom fields in v3 edits; minimal valid ADF doc | REST v3 docs | open |
| V14 | Scheduled trigger `interval: day` syntax | forge-docs | open |
| V15 | Runs on Atlassian eligibility check: CLI command (`forge eligibility`?) and the criteria | forge-docs | open |
| V16 | How to produce the judges' installation link (developer console → Distribution, production environment) | forge-docs distribute | open |
| V17 | Custom UI CSP: is papaparse (no workers) fine with the default CSP? Do we need `permissions.content.scripts`? | forge-docs custom-ui CSP | open |
| V18 | Does `mypermissions?permissions=ADMINISTER` asUser work inside resolvers and actions? | spike | open |
| V19 | Forge SQL maximum row size (TiDB txn-entry-size); keep `data_json` per row well under it | limits-sql | open |
| V20 | Jira app rate limiting model in late 2026 (points/cost based?) and headers to read | developer.atlassian.com rate-limiting | open |
| V21 | Data Center: `entity_property.entity_name` value for issue properties ('IssueProperty'?) | Atlassian Data Center docs/KB | open |
| V22 | Data Center: rule for the AO table prefix from the plugin key | Atlassian Data Center docs | open |
