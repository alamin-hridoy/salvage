# Salvage privacy policy

Last updated: December 20, 2026

Salvage is a Forge app for Jira Cloud. It runs on Atlassian's infrastructure and has no servers or external connections of its own. It uses Jira data and uploaded files only to carry out the imports, dry runs and rollbacks that a Jira administrator starts.

## What Salvage stores
Salvage stores this in Forge storage, which Atlassian hosts for your site:
- The rows and column names of uploaded files, and a short profile of each column.
- Uploaded lookup maps. The user map contains usernames and email addresses.
- Mappings, and the old and new value of every cell in a run. For user fields, this includes names and account IDs.
- An audit trail: what was done, when, the counts, a fingerprint of the file, and the account ID of the person who did it.

## Who can see it
Only Jira administrators of your site can open Salvage. An administrator can see values from any project the app can read, also from projects they can't open themselves.

The app's logs, which the developer can read, contain IDs, counts and error codes. They contain no values from files or issues, no email addresses and no account IDs.

## Rovo
Salvage includes an optional Rovo agent. If an administrator uses it, Atlassian's Rovo receives what the agent needs to answer:
- names of imports, files, columns, Jira fields and options
- up to five common values and five samples of each column, cut to 50 characters, with email addresses hidden
- saved mappings, run totals, and examples of problems with issue keys

If nobody uses the agent, Salvage sends nothing to Rovo.

## How long data is kept
- Salvage deletes nothing by itself. Data stays until an administrator deletes the import or uninstalls the app.
- **Delete** on the Imports tab removes the import's rows, lookup maps, mappings and runs, including the saved old values. An import can't be rolled back after that.
- The audit trail stays for as long as the app is installed.
- After a deletion or an uninstall, Atlassian keeps a recoverable copy for a limited time and then destroys it. For an uninstalled app, this is 28 days. See [Atlassian's documentation](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/).

## What Salvage doesn't do
It uses no cookies, trackers or analytics, and it doesn't sell or share data.

## Questions
Open an issue in this repository. Please don't include personal data or values from your Jira site.
