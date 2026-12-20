# Fixtures — fictional "Risk Register DC 4.2" export

All the data here is invented. The story: Acme's Data Center site used a risk-register app with no cloud version. JCMA moved the issues but left the risk data behind.

## Files
| File | What it is |
|---|---|
| `risk-register-export.csv` | 35 rows, as if exported with the `customFieldValuesWide` recipe (dates reformatted to dd/MM/yyyy to exercise the date transform). It has deliberate problems. |
| `issue-id-map.csv` | Data Center issue ID → Cloud key, from the `issueIdMap` recipe. Includes `10040 → ACME-999`, which doesn't exist. `10031` is missing on purpose. |
| `user-map.csv` | Data Center username → email. "Load demo data" replaces `{{ADMIN_EMAIL}}` with your email. If you upload the file yourself, replace it in a copy first (command in `docs/09-VIDEO-SHOT-LIST.md`). `bwayne` maps to an address that doesn't exist; `ghost` is absent. |
| `expected-cells.csv` | Expected dry-run status and code for every (row, target) cell. |
| `expected-dry-run.json` | Expected totals. |
| `oracle.py` | A small, independent reference implementation of SPEC §4–5 that generated the expected files. It's a second opinion for differential testing. **Don't port it.** If the spec changes, update it and regenerate with `python3 -I oracle.py`. |

## Demo-site state the expectations assume (`scripts/seed-demo.ts` must create exactly this)
- **Projects:**
  - `ACME`: company-managed, issues ACME-1 to ACME-30, type Task.
  - `OPS`: issue OPS-1.
- **Custom fields:**
  - **Risk level:** single select. Options Low, Medium, High, Severe. **Only ACME's context has options.** Jira doesn't let anyone change a global context (FORGE-NOTES V27), so the field also applies to OPS-1, but with nothing to choose from.
  - **Risk owner:** single user picker. Global context.
  - **Review date:** date picker. Global.
  - **Risk score:** number. Global.
  - **Mitigation notes:** paragraph. Global.
- **Values set before the dry run:**
  - ACME-1 Risk level = Low.
  - ACME-2 Risk score = 7.
  - Nothing else, and no issue properties.

**To create this state** (laptop only, as a Jira admin, Node 22.18 or later):
```
JIRA_BASE_URL=https://your-site.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=… node scripts/seed-demo.ts
```
It's safe to run again: it puts the demo fields back to the starting values. It stops if ACME or OPS exists under another name.

## Mapping the expectations assume
Targets 0–6, as in `docs/03-DATA-MODEL.md`:

| # | Column | Target | Transform |
|---|---|---|---|
| 0 | risk_level | Risk level | `option`, caseInsensitive, `optionMap {Critical: Severe}` |
| 1 | owner | Risk owner | `user` via userMap (lookup lowercases the username) |
| 2 | review_date | Review date | `date` dd/MM/yyyy |
| 3 | score | Risk score | `number` |
| 4 | notes | Mitigation notes | `text` → ADF paragraphs |
| 5 | parent_risk_id | property `salvage.riskRegister.parentRisk` | `issueRef` via issueIdMap |
| 6 | — | property `salvage.riskRegister.migratedFrom` | `constant` "Risk Register DC 4.2" |

- **Locator:** `dcIssueId` on `issue_id` via issueIdMap.
- **`emptyCell`:** `skip`.

## Rules encoded (check them against SPEC)
1. A locator failure (`NOT_IN_ID_MAP` or `ISSUE_NOT_FOUND`) marks **every** cell in the row ERROR with that code.
2. Otherwise an empty cell becomes SKIP. Constants are never empty.
3. A transform error becomes ERROR with the transform code.
4. If the context for the issue's project has no such option, the cell is `UNKNOWN_OPTION`. If no context covers the issue, it's `FIELD_NOT_IN_CONTEXT`; the demo data has no such case.
5. Duplicates, over cells still pending for the same (issue, target):
   - Values differ → all CONFLICT `DUPLICATE_DIFFERENT`.
   - Values identical → the first proceeds, and later ones become NOOP `DUPLICATE_SAME`.
6. If the value equals what's already in Jira → NOOP `ALREADY_EQUAL`. Otherwise OK.

## Interesting rows
| Row | What it shows |
|---|---|
| 1 | NOOP: the value is already equal |
| 4, 18, 26 | Critical → Severe through the option map |
| 6 | Exact duplicate of row 5 |
| 7, 8 | Unknown users: one has an email that doesn't resolve, one is missing from the map |
| 9 | 31/02 is an invalid date |
| 10 | "n/a" score |
| 11 | "Extreme" is an unknown option |
| 12 | Parent reference not in the ID map |
| 13 | Row ID not in the ID map |
| 14 | Mapped key doesn't exist |
| 15 | OPS has no options for Risk level, so "High" is an unknown option there |
| 16, 17 | Conflicting duplicates |
| 19 | Case-insensitive option and username |
| 20 | Whitespace trim |
| 21 | Multi-paragraph notes |
