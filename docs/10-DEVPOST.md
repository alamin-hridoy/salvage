# 10 — Devpost submission text

Copy each part into the matching Devpost field.

**Check these before you paste:**
- [x] The rules page says nothing new (codegeist2026.devpost.com/rules). Checked on Dec 21; it asks for a bonus write-up, which is below.
- [x] The numbers match what you saw on the demo site.
- [x] The video link is filled in, and the repository is public.
- [x] You clicked **Submit**. A draft doesn't count. Submitted on Dec 21.

## Project name
Salvage

## Elevator pitch
Salvage brings back the data a retired Data Center app left behind: export it, map it, check it in a dry run, apply it to Jira Cloud, and roll it back if you change your mind.

## Thumbnail
`docs/media/thumbnail.png`

## Gallery
Add these from `docs/media/`, in this order. They're taken from the video.
1. `dry-run.jpg`: the dry run counts every change before anything happens in Jira.
2. `agent-mapping.jpg`: the Rovo agent drafts the mapping.
3. `agent-explains.jpg`: the agent explains why rows failed and how to fix them.
4. `issue-restored.jpg`: the risk data is back on the issue.
5. `rollback-drift.jpg`: the rollback restores 182 values and keeps the one a person changed.

## Category
Apps for Software Teams

## Bonus
Best Agents

## About the project

### Inspiration
Atlassian ends Data Center for most products on March 28, 2029, so many teams are moving to Cloud. The migration assistant moves an app's data only if the app's vendor built a path for it. If there's no Cloud version, years of risk ratings, owners, review dates and issue links stay in the old database.

The way out today is a script, or a CSV import with no preview and no way back. On a production Jira, that's a scary afternoon. I wanted a tool that shows what will happen first, and can undo it.

### What it does
Salvage is an admin page and a Rovo agent for Jira Cloud.

1. **Export:** it writes read-only SQL that pulls the data out of a PostgreSQL or MySQL Data Center database. The admin runs it.
2. **Map:** it matches columns with Jira fields or issue properties. Old issue IDs, usernames and option names are translated into their Cloud versions.
3. **Dry run:** it compares every cell with Jira and lists what would change, what's already right and what can't be written, with a fix for each kind of problem.
4. **Apply:** it saves each old value, then writes. A value that changed since the dry run is left alone.
5. **Roll back:** it restores the old values, except those people edited after the import. These are kept and reported.

**The Salvage Assistant** does the slow part in Rovo Chat. It reads the import, drafts the mapping, notices that "Critical" isn't an option in Cloud, starts a dry run and explains why rows failed. It can't change an issue. A person approves the mapping and clicks Apply.

Dev teams get their triage context back on the issues they work on: how risky is this, who owns it, when was it last reviewed.

### How I built it
- **Forge** with TypeScript: a Custom UI admin page (React, Atlaskit), Forge SQL, and a queue with a 15-minute consumer for dry runs, applies and rollbacks.
- **A Rovo agent with eight actions.** Six only read, one saves a draft and one starts a dry run. The admin page and the agent use the same code, so they follow the same rules.
- **Jira Cloud REST API v3** for fields, options, users, issues and issue properties.
- **Tests:** more than 700. A separate reference program calculates the expected result for each of the 245 cells in the demo file, and Salvage has to match all of them. The export SQL runs on real PostgreSQL and MySQL servers in the tests.

### Challenges
- **Undo without overwriting people.** A run can stop after Jira made a change but before Salvage recorded it. So Salvage marks each cell before it writes, and compares with Jira when it continues.
- **An agent that's useful but harmless.** Text in an uploaded file could try to give the agent orders. Instructions in a prompt aren't enough, so the agent's code has no path to the part that writes to Jira. A test fails if someone adds one.
- **Platform limits.** Files go up in chunks. Long runs work in batches, save their position and continue in a new queue event. Salvage waits when Jira asks it to slow down.

### What I'm proud of
The dry run finds seven different kinds of problems in the demo file before anything is written. After a manual edit, the rollback restored 182 of 183 values and kept the one a person had changed.

### What I learned
Most of the work in a data migration is in the exceptions: the user without an email address, the option that was renamed, the date that could be March or October. A tool that names them clearly is worth more than one that guesses.

### What's next
- More field types, such as several users or several options in one field.
- Recipes for the tables of popular retired apps.
- A tested limit for large files. Salvage accepts 20,000 rows, but I haven't run that many on a live site yet.

## Built with
Forge, Rovo, Jira Cloud REST API, Forge SQL, TypeScript, React, Atlaskit, Node.js, Vite, Vitest

## How it meets the technology requirement
Salvage is a Forge app that integrates with Jira Cloud and Rovo. Its manifest uses the modules `jira:adminPage`, `rovo:agent`, `action`, `consumer`, `trigger`, `scheduledTrigger` and `sql`. It reads and updates issues through the Jira Cloud REST API v3. The Forge CLI reports it as eligible for Runs on Atlassian. The project was started in December 2026.

## Bonus write-up: Best Agents
Salvage includes a Rovo agent, the **Salvage Assistant** (`rovo:agent`), with eight actions. It does the slow part of a data import and leaves every decision about Jira to a person.

**What it does in Rovo Chat**
- Reads the uploaded file's profile and the site's Jira fields and options, then drafts a complete mapping. It spots old values that don't exist in Cloud, such as "Critical", and suggests a match.
- Starts a dry run once a person has approved the mapping.
- Explains why rows failed, and how to fix each kind of problem.
- Writes the read-only SQL to export data from the old Data Center database.

**Why it's safe to use on a real Jira**
- Six actions only read, one saves a draft and one starts a dry run, which doesn't change Jira. There is no action to approve a mapping, apply it or roll it back.
- The agent's code has no path to the part of Salvage that writes to issues. A test fails if someone adds one.
- Every action first checks that the person asking is a Jira administrator.
- An uploaded file can contain text that tries to give the agent orders. I tested that with a hostile file on a live Jira site, and the agent ignored the order.
- The agent can still suggest a poor match, so the approval dialog lists every value it translated before anything runs.

The admin page and the agent share the same code, so both follow the same rules. Without Rovo, the admin page still does the whole job.

## Links
- Installation: https://developer.atlassian.com/console/install/68b2613d-22de-4f98-909e-d1cb2be9debb?signature=AYABeCrzVfllI9WvEZmqW5RCZiwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBQfXg1d%2FeK1ZR2hNBHn2qIAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDF1IZhIqLPO1UW6C5QIBEIA77rN7tUJrJ9vOQ7K%2Fq97qeUCerMoaSTtDa7bStINErQDmrzt3E%2FVxcjvmV%2FhFbxyaEz%2FrHI9wFXnMjCgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgENcxGqnt%2FeYJ2XgxYe3NHuAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMBgblo5hZvVkNLZ1eAgEQgDtqYAppa2LlQoRGh1Qs2vQ9BbHcpW2hlchHOtef4lOUpIsQacv4yrOxL29Xe8JigyrgR%2BEb4cUWxutmdwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAWi7n6KbaZZN9l8gzSw9U4YAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz9gx65aSgNnj%2FAXDACARCAOwkMhgJ%2BNxBOeuhruQgoepjy97sx1y1h%2Ff2BdFBLIaIGVF%2FAVJk5dKc51CcLJ7VfJDTmOZld8waC8JEPAgAAAAAMAAAQAAAAAAAAAAAAAAAAABKbFd0jq4Qr6jqfcVnajpD%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKRFz95fSFwPJTeVfQ1SmBpx7tdqe4oen2CZn7w9baM60ngLbVPCfLNUlf4LlTsKMdu1Dr2vLy%2FyDrzOBzIKlqsIYo%3D&product=jira
- For the "Try it out" field, which takes 255 characters at most: https://github.com/alamin-hridoy/salvage#install
- Code: https://github.com/alamin-hridoy/salvage
- Video: https://youtu.be/JheKnECn_2s

## Setup instructions for judges
You need a Jira Cloud test site where you're an administrator. Rovo is optional; without it, everything except the agent works.

1. Open the installation link and install Salvage on your site.
2. In Jira, open **Settings (the gear) > Marketplace apps**, then click **Salvage** in the sidebar. (**Jira apps** in the same menu is Jira's own settings.) The first time, setting up the storage can take up to a minute.
3. **Quick look, no setup:** click **Load demo data** on the Imports tab and open the Data tab. On the Recipes tab, enter a field name and a project key to see the export SQL.
4. **Full run:** the demo data belongs to two demo projects. Create them with the seed script from the repository (Node 22.18 or later):
   ```
   git clone https://github.com/alamin-hridoy/salvage.git && cd salvage
   JIRA_BASE_URL=https://your-site.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=… node scripts/seed-demo.ts
   ```
5. Open the **Mapping** tab of the import. Click **Suggest mapping**. If `score` stays empty because your site has other score fields, choose **Risk score** for it. Click **Map "Critical"** and choose **Severe**. Click **Save draft**, **Approve mapping…** and **Approve mapping**.
6. Click **Start dry run**. Expected: 145 OK, 11 no change, 1 skipped, 16 errors, 2 conflicts. The errors are deliberate mistakes in the demo file.
7. Click **Apply to Jira…** and confirm. `ACME-4` now has Risk level Severe.
8. Change the Risk score of `ACME-3`, then click **Roll back…** on the apply run. Expected: 144 rolled back, 1 drift. Your change is kept.
9. **With Rovo:** open Salvage Assistant in Rovo Chat and ask "Map my latest import to Jira fields" or "Why did rows fail in my last dry run?"

The video uses a larger mapping with two issue properties, so it shows 183 OK instead of 145.
