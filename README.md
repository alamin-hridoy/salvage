# Salvage

**Working name:** Salvage. Rename it freely; check Marketplace for a name clash before you list it (M7).

**What it is:** a Forge app for Jira Cloud. It brings back data that a retired Data Center app left behind after a cloud migration. That data has no automated migration path, so JCMA skips it.

The admin:
1. Exports the old app's data from Data Center, using SQL "recipes" the app generates.
2. Uploads the CSV.
3. Maps columns to Jira Cloud fields or issue properties, alone or with the Rovo agent.
4. Runs a dry run.
5. Applies the changes.
6. Can roll back.

**Built for:** Codegeist 2026.
- Deadline: **Tue Dec 22, 2026, 12:00 PM PT**. That's **Wed Dec 23, 2:00 AM in Dhaka**.
- Aim to submit on **Dec 21**.
