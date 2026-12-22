# Salvage

**Salvage brings back the data a retired Jira Data Center app left behind, and puts it into Jira Cloud.** It's a Forge app for Jira administrators and migration consultants.

**[Watch the demo](https://youtu.be/JheKnECn_2s)** (3 minutes)

## The problem
When a site moves from Jira Data Center to Cloud, the migration assistant moves an app's data only if the app's vendor built a path for it. If the app has no Cloud version, its data stays in the old database: risk ratings, owners, review dates, links between issues.

Atlassian ends Data Center for most products on March 28, 2029. Today, admins re-type this data, write scripts, or import a CSV without a preview or a way back.

## What Salvage does
1. **Export.** Salvage writes read-only SQL for your old PostgreSQL or MySQL database. You run it yourself; Salvage never connects to Data Center.
2. **Upload.** Add the CSV file. Salvage describes every column.
3. **Map.** Match columns with Jira fields or issue properties. Salvage suggests matches, or the Rovo agent drafts the mapping for you. It translates old issue IDs, usernames and option names into their Cloud versions.
4. **Dry run.** See every change and every problem before anything happens in Jira.
5. **Apply.** Every old value is saved first. Values that changed since the dry run are left alone.
6. **Roll back.** Salvage restores the old values, except those people changed after the import. These are kept and reported.

## Try it

### Install
1. Open the **[installation link](https://developer.atlassian.com/console/install/68b2613d-22de-4f98-909e-d1cb2be9debb?signature=AYABeCrzVfllI9WvEZmqW5RCZiwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQfXg1d%2FeK1ZR2hNBHn2qIAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDF1IZhIqLPO1UW6C5QIBEIA77rN7tUJrJ9vOQ7K%2Fq97qeUCerMoaSTtDa7bStINErQDmrzt3E%2FVxcjvmV%2FhFbxyaEz%2FrHI9wFXnMjCgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgENcxGqnt%2FeYJ2XgxYe3NHuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMBgblo5hZvVkNLZ1eAgEQgDtqYAppa2LlQoRGh1Qs2vQ9BbHcpW2hlchHOtef4lOUpIsQacv4yrOxL29Xe8JigyrgR%2BEb4cUWxutmdwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWi7n6KbaZZN9l8gzSw9U4YAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz9gx65aSgNnj%2FAXDACARCAOwkMhgJ%2BNxBOeuhruQgoepjy97sx1y1h%2Ff2BdFBLIaIGVF%2FAVJk5dKc51CcLJ7VfJDTmOZld8waC8JEPAgAAAAAMAAAQAAAAAAAAAAAAAAAAABKbFd0jq4Qr6jqfcVnajpD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKRFz95fSFwPJTeVfQ1SmBpx7tdqe4oen2CZn7w9baM60ngLbVPCfLNUlf4LlTsKMdu1Dr2vLy%2FyDrzOBzIKlqsIYo%3D&product=jira)** and choose your site. You need to be a Jira administrator. Use a test site.
2. In Jira, open **Settings (the gear) > Marketplace apps**, then click **Salvage** in the sidebar. (**Jira apps** in the same menu is Jira's own settings.) The first time, setting up the storage can take up to a minute.

Rovo is optional. Without it, everything except the agent works.

### Quick look (2 minutes, nothing to set up)
- **Recipes** tab: enter a field name such as `Risk level` and a project key such as `ACME`, and Salvage writes the export SQL.
- **Imports** tab: click **Load demo data**. This adds an invented risk register with 35 rows and several deliberate mistakes. Open the **Data** tab to see what Salvage found in each column.

### Full run (10 minutes)
The demo data belongs to two demo projects. This script creates them, with five custom fields and 31 issues. You need Node 22.18 or later and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) of a Jira administrator.

```
git clone https://github.com/alamin-hridoy/salvage.git && cd salvage
JIRA_BASE_URL=https://your-site.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=… node scripts/seed-demo.ts
```

It's safe to run again: it only touches its own projects, `ACME` and `OPS`, and puts the demo fields back to the start.

Then, in Salvage:
1. **Imports** tab: click **Load demo data**, then open the **Mapping** tab of that import.
2. Click **Suggest mapping**. It fills in five columns. If `score` stays empty because your site has other score fields, choose **Risk score** for it. Next to `risk_level`, click **Map "Critical"** and choose **Severe**, because Cloud has no option called Critical.
3. Click **Save draft**, then **Approve mapping…** and **Approve mapping**.
4. Click **Start dry run**. You should see **145 OK, 11 no change, 1 skipped, 16 errors and 2 conflicts**. The errors are the deliberate mistakes; each group says how to fix it.
5. Click **Apply to Jira…**, tick the box and confirm. Open `ACME-4`: its Risk level is now Severe.
6. Change the **Risk score** of `ACME-3` by hand. Go back to the apply run on the **Runs** tab and click **Roll back…**. You should see **144 rolled back and 1 drift**: your own change was kept.
7. The **Audit** tab lists every step.

The video uses a larger mapping with two issue properties. It gives 183 OK, 13 no change, 26 skipped, 21 errors and 2 conflicts. [fixtures/README.md](fixtures/README.md) describes it.

### With Rovo
Open Rovo Chat, choose **Salvage Assistant** and try:
- "Map my latest import to Jira fields"
- "Why did rows fail in my last dry run?"
- "Write the SQL to export a custom field from Data Center"

## Why it's safe
- **The agent can't change issues.** It can read, save a draft mapping and start a dry run. Only a person can approve a mapping, apply or roll back, and only in the admin page.
- **Administrators only.** Every request checks this first.
- **Nothing leaves Atlassian.** Salvage has no external connections and no servers of its own. The Forge CLI reports it as eligible for Runs on Atlassian.
- **No values in logs.** Only IDs, counts and codes.

What Salvage stores, and how to delete it: [PRIVACY.md](PRIVACY.md). The threat model is in [docs/05-SECURITY.md](docs/05-SECURITY.md).

## Good to know
- Supported fields: text, paragraph, number, date, date and time, single select, labels, single user and URL. Issue properties can hold anything else. Fields that belong to one team-managed project aren't supported yet.
- A file can have up to 20,000 rows, 50 columns and 25 MB. Runs of that size haven't been tested on a live site.
- The export recipes were tested on real PostgreSQL 16 and MySQL 8.4 servers with an invented Jira database, not on a live Data Center site.
- In the issue history, changes appear under the app's name. The Audit tab shows who started each run.

## How it's built
Forge (Node 24, TypeScript), a Custom UI admin page with React and Atlaskit, Forge SQL, a Forge queue with a 15-minute consumer, and a Rovo agent with eight actions.

| Folder | What's inside |
|---|---|
| `app/src/core` | The rules: reading columns, converting values, planning, drift checks, recipes. No Forge code, fully unit-tested |
| `app/src/adapters` | Jira and Forge SQL access. One single file can change issues |
| `app/src/runner` | Dry run, apply and rollback in the background |
| `app/src/rovo` | The agent's actions |
| `app/static/admin` | The admin page |
| `fixtures` | The demo export and the expected result for each of its 245 cells, from an independent reference program |
| `docs` | Specification, architecture, security, decisions and verified platform facts |

### Run your own copy
You need Node 24 and the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/).

```
cd app
npm ci && npm --prefix static/admin ci
npm run check        # types, lint and tests
npm run build:ui
forge register       # gives your copy its own app ID
forge deploy && forge install
```

`npm run check:recipes` runs the export SQL on temporary PostgreSQL and MySQL databases. It needs Docker.

## License
[MIT](LICENSE). All demo data is invented.
