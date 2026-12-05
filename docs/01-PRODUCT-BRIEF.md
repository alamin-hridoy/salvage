# 01 — Product brief

## Problem
Atlassian's Data Center end of life:

| Date | What happens |
|---|---|
| Mar 30, 2026 | No more Data Center sales to new customers |
| Mar 30, 2028 | Last purchases by existing customers |
| Mar 28, 2029 | Licences expire and Data Center goes read-only |

Thousands of Jira sites are migrating with the Jira Cloud Migration Assistant (JCMA).

JCMA moves app data only when the app's vendor built an automated migration path (support.atlassian.com, "What gets migrated with the Jira Cloud Migration Assistant"). For apps with no cloud version, or none on a path, the data stays behind. Typical leftovers:
- Custom field values from app-provided field types.
- Data in Active Objects tables (`AO_*`).
- Entity properties.
- App-specific links and hierarchy.

The documented fix is manual: recreate the field in Cloud, then fill the values with a CSV export and import.

## What admins do today, and why it hurts
- **Native CSV import (External System Import):** updates existing issues only when an *Issue Key* column is mapped. It is admin-only and needs a Summary column. Community threads show people regularly creating duplicates by mistake.
  - Atlassian's JSM import doc warns that updating via CSV can reset columns not in the file to defaults.
  - It knows nothing about Data Center issue IDs, user keys, option IDs or issue properties.
  - It has no rollback.
- **Scripts against the REST API:** they work, but need a developer, can't be checked in advance, and leave no audit trail.
- **Solution partners:** they do this by hand per customer, which is expensive and slow.

## Competition (checked Dec 5, 2026) — be honest about it
Generic "update existing issues from CSV/Excel with a preview" is **already crowded** on the Marketplace:
- **Excel to Jira Importer and Updater:** runs on Atlassian, reviews changes first, matches by key or a stable ID.
- **Excel Import and Update for Jira:** row checks, updates by key.
- **Excel Import & Export for Jira:** dry-run validation, reusable mappings.
- **A CSV/Excel subtask importer** with GPT-4o field mapping.
- **Vendor-specific migration helpers**, for example Agile Hive Migration Helper (about 27 installs). These cover one vendor's app only.

So **we do not compete as "a CSV importer with dry run."** We win only on migration-specific features none of those apps list:
1. **Data Center-side export recipes.** Generated SQL that pulls the stranded data straight from the Data Center database: custom field values, option labels, entity properties, AO table discovery, the ID→key map and the user map.
2. **Translation of Data Center identities:**
   - Data Center numeric issue IDs → Cloud keys, via the exported ID map.
   - Data Center usernames/user keys → Cloud account IDs, via email.
   - Old option labels → new option values, via an option map.
3. **Issue properties as a first-class target.** Retired-app metadata often has no matching field. Vendor helpers like Agile Hive's already land data there.
4. **Rollback with drift detection,** plus an audit log tied to a file hash. This is migration-grade safety.
5. **A Rovo agent** that proposes the mapping and explains dry-run errors in plain language. It also writes the export SQL for a given field. It can't write to issues.

**Risk:** an importer vendor adds 1–3 in a release. The window is the Data Center end-of-life period (2026–2029), so that's acceptable for a hackathon entry and a services lead magnet.

## Who it's for
- **Primary:** Jira Cloud site admins and Atlassian solution partners' migration consultants, during or after a JCMA migration.
- **Secondary:** admins switching from one cloud app to another, where the old app exports CSV.

## What success looks like
- **Codegeist:** a category placing, or one bonus (Best Agents, Best MCP App or Best Marketplace Published App).
- **After Codegeist:** proof of skill for partner outreach ("I built the rescue tool"), plus a free Marketplace listing that brings migration leads.
- **Marketplace revenue:** treat it as a bonus, not the plan. Migration utilities are used once per customer.

## Business model (after Codegeist, hypothesis)
- The app is free on the Marketplace. Atlassian takes 0% of eligible Forge revenue up to $1M lifetime, if you charge later.
- Paid service: "retired-app data rescue" per app per site, sold through solution partners. This matches Path 1 of the plan.
