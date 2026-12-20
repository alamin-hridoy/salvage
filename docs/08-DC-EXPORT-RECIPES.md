# 08 — Data Center export recipes

These recipes are SQL that the **admin runs on their own Jira Data Center database**. Run them against a replica or as a read-only user. Salvage generates them in the Recipes tab (`app/src/core/recipes/`). This doc is the reference for the generator and its snapshot tests.

**Ground rules for the generator:**
- Every output starts with this banner:
  ```
  -- Salvage recipe <kind> (<dialect>) — READ-ONLY. Run on a replica or with a read-only user. Generated <ISO date>.
  ```
- Parameters are validated:
  - Field names and type keys: `^[A-Za-z0-9 _.:()/-]{1,255}$`.
  - Project keys: `^[A-Z][A-Z0-9_]{0,9}$`.
  - Property keys: `^[a-zA-Z0-9._-]{1,255}$`.
- Values are emitted as string literals with `'` doubled.
- Column aliases are snake_case slugs of the field name (`Risk level` → `risk_level`). This avoids identifier quoting across dialects and Oracle's alias length limits. If two slugs collide, add a suffix `_2`. A word MySQL reserves gets `_value` (`Order` → `order_value`), and a name that starts with a digit gets `field_` in front (2026-12-20).
- **Known limits (say so in the UI):**
  - App-provided field types may store values in their own Active Objects tables rather than `customfieldvalue`. Use `appFieldDiscovery` and `aoTableDiscovery` first.
  - Cascading selects aren't resolved in v1.

Table and column names come from Atlassian's Data Center docs:
- developer.atlassian.com/server/jira/platform/database-custom-fields.
- KB "How to retrieve all custom field configurations and custom field values in Jira Data Center from the database".
- KB "How to find or view an Issue from the database with SQL queries".

The issue key is `project.pkey + '-' + jiraissue.issuenum`. Select values live in `customfieldoption`; `customfieldvalue.stringvalue` holds the option ID.

## Kind 1 — appFieldDiscovery
Finds the custom fields that belong to the retired app, by the type-key prefix (the plugin key).

PostgreSQL / MySQL / SQL Server / Oracle (portable):
```sql
SELECT cf.id AS custom_field_id, cf.cfname AS field_name, cf.customfieldtypekey AS type_key,
       COUNT(cfv.id) AS value_rows
FROM customfield cf
LEFT JOIN customfieldvalue cfv ON cfv.customfield = cf.id
WHERE cf.customfieldtypekey LIKE 'com.example.riskregister:%'
GROUP BY cf.id, cf.cfname, cf.customfieldtypekey
ORDER BY value_rows DESC;
```
Parameter: `pluginKey` (it becomes `'<pluginKey>:%'`; an underscore in it is escaped as `\_`).

## Kind 2 — customFieldValuesWide
One row per issue and one column per selected field. Multi-values are joined with `;`, and select options are resolved to labels.

PostgreSQL:
```sql
SELECT ji.id AS dc_issue_id,
       p.pkey || '-' || ji.issuenum AS dc_issue_key,
       string_agg(CASE WHEN cf.cfname = 'Risk level'  THEN COALESCE(cfo.customvalue, cfv.stringvalue, CAST(cfv.numbervalue AS text), cfv.textvalue, to_char(cfv.datevalue, 'YYYY-MM-DD HH24:MI:SS')) END, ';') AS risk_level,
       string_agg(CASE WHEN cf.cfname = 'Review date' THEN COALESCE(cfo.customvalue, cfv.stringvalue, CAST(cfv.numbervalue AS text), cfv.textvalue, to_char(cfv.datevalue, 'YYYY-MM-DD HH24:MI:SS')) END, ';') AS review_date
FROM customfieldvalue cfv
JOIN customfield cf ON cf.id = cfv.customfield
JOIN jiraissue ji   ON ji.id = cfv.issue
JOIN project p      ON p.id = ji.project
LEFT JOIN customfieldoption cfo ON cfo.customfield = cfv.customfield AND CAST(cfo.id AS text) = cfv.stringvalue
WHERE cf.cfname IN ('Risk level', 'Review date')
  AND p.pkey IN ('ACME', 'OPS')
GROUP BY ji.id, p.pkey, ji.issuenum
ORDER BY ji.id;
```

MySQL:
```sql
SET SESSION group_concat_max_len = 1000000;

SELECT ji.id AS dc_issue_id,
       CONCAT(p.pkey, '-', ji.issuenum) AS dc_issue_key,
       GROUP_CONCAT(CASE WHEN cf.cfname = 'Risk level'  THEN COALESCE(cfo.customvalue, cfv.stringvalue, CAST(cfv.numbervalue AS CHAR), cfv.textvalue, DATE_FORMAT(cfv.datevalue, '%Y-%m-%d %H:%i:%s')) END SEPARATOR ';') AS risk_level,
       GROUP_CONCAT(CASE WHEN cf.cfname = 'Review date' THEN COALESCE(cfo.customvalue, cfv.stringvalue, CAST(cfv.numbervalue AS CHAR), cfv.textvalue, DATE_FORMAT(cfv.datevalue, '%Y-%m-%d %H:%i:%s')) END SEPARATOR ';') AS review_date
FROM customfieldvalue cfv
JOIN customfield cf ON cf.id = cfv.customfield
JOIN jiraissue ji   ON ji.id = cfv.issue
JOIN project p      ON p.id = ji.project
LEFT JOIN customfieldoption cfo ON cfo.customfield = cfv.customfield AND CAST(cfo.id AS CHAR) = cfv.stringvalue
WHERE cf.cfname IN ('Risk level', 'Review date')
  AND p.pkey IN ('ACME', 'OPS')
GROUP BY ji.id, p.pkey, ji.issuenum
ORDER BY ji.id;
```
MySQL's `group_concat_max_len` defaults to 1024, which would cut long values, so the recipe raises it first. Run both statements in the same session.

SQL Server and Oracle differences (the generator applies these):

| Piece | SQL Server | Oracle |
|---|---|---|
| Key concat | `p.pkey + '-' + CAST(ji.issuenum AS varchar(20))` | `p.pkey \|\| '-' \|\| ji.issuenum` |
| Aggregate | `STRING_AGG(x, ';')` (2017+) | `LISTAGG(x, ';') WITHIN GROUP (ORDER BY x)` |
| Number → text | `CAST(cfv.numbervalue AS varchar(50))` | `TO_CHAR(cfv.numbervalue)` |
| Date → text | `CONVERT(varchar(19), cfv.datevalue, 120)` | `TO_CHAR(cfv.datevalue, 'YYYY-MM-DD HH24:MI:SS')` |
| Option id compare | `CAST(cfo.id AS varchar(50)) = cfv.stringvalue` | `TO_CHAR(cfo.id) = cfv.stringvalue` |
| Long text | `CAST(cfv.textvalue AS nvarchar(max))` | `DBMS_LOB.SUBSTR(cfv.textvalue, 4000, 1)` |

**Notes:**
- Numbers come out as the database prints doubles. A whole number might print as `7` or `7.0`; Salvage's `number` transform accepts both.
- Dates come out as `yyyy-MM-dd HH:mm:ss`, in the time zone of the database session. Set it to the time zone of the Jira server if days are off by one. Map them with `date` format `yyyy-MM-dd HH:mm:ss`, or with `datetime`.
- User-picker fields hold the user **key**. Pair them with the `userMap` recipe.

## Kind 3 — issueIdMap
```sql
-- PostgreSQL / Oracle
SELECT ji.id AS dc_issue_id, p.pkey || '-' || ji.issuenum AS issue_key
FROM jiraissue ji JOIN project p ON p.id = ji.project
WHERE p.pkey IN ('ACME', 'OPS')
ORDER BY ji.id;
```
(MySQL uses `CONCAT`; SQL Server uses `+` with a CAST.)
- **Optional parameter `keyRenames`**, for example `ACME→ACM`. Use it if a project key changed during migration. The generator wraps the key expression in a `CASE` to rewrite the prefix.
- Salvage checks every key exists during the dry run (`ISSUE_NOT_FOUND`).

## Kind 4 — userMap
Maps both the user key and the username to an email, so either form in the export resolves.
```sql
-- PostgreSQL and MySQL
SELECT au.user_key AS dc_user, MIN(cu.email_address) AS email
FROM app_user au
JOIN cwd_user cu ON cu.lower_user_name = au.lower_user_name
WHERE cu.email_address <> ''
  AND cu.active = 1
GROUP BY au.user_key
UNION
SELECT au.lower_user_name AS dc_user, MIN(cu.email_address) AS email
FROM app_user au
JOIN cwd_user cu ON cu.lower_user_name = au.lower_user_name
WHERE cu.email_address <> ''
  AND cu.active = 1
  AND NOT EXISTS (
    SELECT 1 FROM app_user other
    WHERE LOWER(other.user_key) = au.lower_user_name AND other.lower_user_name <> au.lower_user_name
  )
GROUP BY au.lower_user_name
ORDER BY dc_user;
```
- **Caveats:**
  - Users without an email are left out (2026-12-20), because Salvage refuses a map with empty values.
  - After a rename, someone's old username can belong to a new person. User fields hold the key, so such a name stays with the person whose key it is (2026-12-20). Without this, the map has two emails for one name and Salvage refuses it.
  - With several user directories, `MIN` picks one email. The UI says so.
  - Inactive users are excluded. Add a toggle to include them; Cloud may still have their accounts.
- **Privacy:** this file contains emails. Salvage stores it only for the job's lifetime and purges it with the job.

## Kind 5 — entityProperties
First find which entity types and keys exist, then export:
```sql
SELECT entity_name, property_key, COUNT(*) AS rows_count
FROM entity_property
GROUP BY entity_name, property_key
ORDER BY rows_count DESC;

-- then, for issue properties (check the entity_name value from the query above; usually 'IssueProperty'):
SELECT ep.entity_id AS dc_issue_id,
       p.pkey || '-' || ji.issuenum AS dc_issue_key,
       ep.property_key,
       ep.json_value
FROM entity_property ep
JOIN jiraissue ji ON ji.id = ep.entity_id
JOIN project p    ON p.id = ji.project
WHERE ep.entity_name = 'IssueProperty'
  AND ep.property_key = 'com.example.riskregister.meta'
ORDER BY ep.entity_id;
```
Map `json_value` with the `json` transform to an issue-property target.

## Kind 6 — aoTableDiscovery
Lists Active Objects tables and their approximate row counts. App data that isn't in custom fields lives here.

| Dialect | Query |
|---|---|
| PostgreSQL | `SELECT relname AS table_name, n_live_tup AS approx_rows FROM pg_stat_user_tables WHERE relname LIKE 'AO\_%' ORDER BY n_live_tup DESC;` |
| MySQL | `SELECT table_name, table_rows AS approx_rows FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'AO\_%' ORDER BY table_rows DESC;` |
| SQL Server | `SELECT t.name AS table_name, SUM(p.rows) AS approx_rows FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1) WHERE t.name LIKE 'AO[_]%' GROUP BY t.name ORDER BY approx_rows DESC;` |
| Oracle | `SELECT table_name, num_rows AS approx_rows FROM user_tables WHERE table_name LIKE 'AO\_%' ESCAPE '\' ORDER BY num_rows DESC NULLS LAST;` |

**AO table owner:** the `AO_xxxxxx_` prefix is derived from the app's plugin key. Atlassian docs describe it as a hash of the plugin key. **Verify the exact rule** before showing "this table belongs to app X" in the UI. Until then, show only the list and counts.

In PostgreSQL, AO tables are uppercase and need double quotes: `SELECT * FROM "AO_1A2B3C_RISK";`. The UI shows this tip.

## How to export the results as CSV
- **PostgreSQL (psql):** `\copy (<query without trailing semicolon>) TO 'export.csv' WITH CSV HEADER ENCODING 'UTF8'`
- **MySQL, SQL Server, Oracle:** use a client like DBeaver, MySQL Workbench or SSMS. Choose export to CSV, UTF-8, with a header row.
- In every case, open the file in a text editor, not Excel. Excel can mangle IDs and dates.
