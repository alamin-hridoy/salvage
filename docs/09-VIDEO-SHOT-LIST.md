# 09 — Video shot list

**Recorded on 2026-12-20:** 2:50, with captions instead of a voice. The scenes are the ones below, in the same order, and the numbers match. The captions are shorter than the lines under "Say".

For a new take: target 4:30 with a voice. Judges may stop at 5:00, so stay under it. Record each scene on its own and cut out the waiting.

## Once, before the first take
1. Run the seed script (command in [fixtures/README.md](../fixtures/README.md)).
2. Put the three files in an empty folder, so the file dialog shows nothing else. Use the email address of your own Atlassian account:
   ```
   mkdir -p ~/salvage-demo
   cp fixtures/risk-register-export.csv fixtures/issue-id-map.csv ~/salvage-demo/
   sed 's/{{ADMIN_EMAIL}}/you@example.com/' fixtures/user-map.csv > ~/salvage-demo/user-map.csv
   ```
3. Do the whole flow once without recording. Write down the numbers you see. If they differ from this list, say the ones on the screen.
4. Browser: 1080p window, zoom 125–150%, bookmarks bar hidden, other tabs closed, notifications off.
5. Open in tabs: Salvage, the issue `ACME-4`, the issue `ACME-3`, and Jira with Rovo Chat ready.

Your name appears as Risk owner and in the Audit tab. Your email address doesn't appear in Salvage. Don't open the user map file on camera.

## Scenes

### 1. The problem — 0:00 to 0:20
- **Show:** `docs/media/title-card.png` for 3 seconds, then `ACME-4` with an empty Risk level.
- **Say:** "Salvage is for Jira admins who moved from Data Center to Cloud. Acme's risk register app had no Cloud version, so its risk ratings, owners and review dates stayed behind in the old database. Salvage brings them back."

### 2. Export — 0:20 to 0:45
- **Do:** Salvage › **Recipes**. What to export: **Custom field values**. Database: **PostgreSQL**. Field names: `Risk level`, `Risk owner`, `Review date`, one per line. Project keys: `ACME`. Scroll through the SQL and click **Copy SQL**.
- **Say:** "First, Salvage writes the SQL. It's read-only, and the admin runs it on their own database. There are also recipes for the issue IDs and the users."

### 3. Upload — 0:45 to 1:05
- **Do:** **Imports**. Choose `risk-register-export.csv`, click **Upload 35 rows**. On the **Data** tab, upload `issue-id-map.csv` and `user-map.csv`. Scroll over the column profile.
- **Say:** "Upload the export and the two maps. Salvage shows what's in each column: types, date formats, empty cells."

### 4. The agent drafts the mapping — 1:05 to 1:50
- **Do:** Rovo Chat › **Salvage Assistant**. Paste:
  > Map my latest import to Jira fields. Use the issue property salvage.riskRegister for two more values: parent_risk_id at the path parentRisk, and the fixed text "Risk Register DC 4.2" at the path migratedFrom.
- **Do:** Rovo shows the draft and asks first. Click **Confirm selected**.
- **Show:** the table in the answer, and the line that maps Critical to Severe.
- **Say:** "Now the Salvage agent drafts the mapping. In the old app the highest level was Critical. Cloud doesn't have that option, so the agent proposes Severe, and asks me to check it."

### 5. A person approves — 1:50 to 2:05
- **Do:** Salvage › **Imports** › **View** › **Mapping**. Point at "Saved by the Rovo agent". **Approve mapping…**, scroll the list of changes, **Approve mapping**.
- **Say:** "The agent can only draft. Approving is up to me."

### 6. Dry run — 2:05 to 2:30
- **Do:** **Start dry run**. The Runs tab opens by itself. Show the totals, then **Problems to fix**.
- **Expect:** OK 183 · No change 13 · Skipped 26 · Error 21 · Conflict 2.
- **Say:** "Nothing has changed in Jira yet. This is what would happen: 183 changes, and 23 cells Salvage won't touch, with the reason for each."

### 7. Ask why — 2:30 to 2:55
- **Do:** Rovo Chat: "Why did rows fail in my last dry run?"
- **Say:** "The agent explains the problems and how to fix each one."

### 8. Apply — 2:55 to 3:25
- **Do:** Runs tab: **Apply to Jira…**, tick "I have a backup, or this is a test site", **Apply to Jira**. Show the progress bar and **Applied 183**. Switch to `ACME-4` and reload: Risk level is Severe.
- **Say:** "Apply saves every old value first, then writes. And here's the risk rating, back on the issue where the team works."

### 9. Roll back — 3:25 to 4:00
- **Do:** `ACME-3`: change Risk score to 99. Back to the apply run: **Roll back…**, tick the box, **Roll back**.
- **Expect:** Rolled back 182 · Drift 1. Reload `ACME-3`: the score is still 99.
- **Say:** "Changed your mind? Roll back. Salvage restores the old values, but keeps the one I changed by hand, and tells me about it."

### 10. Trust — 4:00 to 4:20
- **Do:** **Audit** tab, scroll slowly.
- **Say:** "Every step is in the audit trail. The data stays on Atlassian, only admins get in, and the agent has no way to write to an issue."

### 11. End — 4:20 to 4:30
- **Show:** `docs/media/end-card.png`.
- **Say:** "Salvage. Get your app data back."

## If the agent doesn't play along
Ask again in a new chat. If that fails too, map by hand and say "Salvage suggests the mapping" in scene 4:
1. **Mapping** tab › **Suggest mapping**. Five columns are filled in. If `score` stays empty because your site has other score fields, choose **Risk score** for it.
2. `risk_level`: **Map "Critical"** › **Severe**.
3. `parent_risk_id`: target **Issue property…**, Convert as **Issue reference**.
4. **Add a fixed value**: target **Issue property…**, Path `migratedFrom`, Fixed value `Risk Register DC 4.2`.
5. **Save draft**.

Steps 1, 2 and 5 alone also work. The dry run then shows OK 145 · No change 11 · Skipped 1 · Error 16 · Conflict 2, and the rollback 144 and 1.

The Best Agents bonus needs the agent on screen, so keep scene 4 or 7 with Rovo if you can.

## Reset for another take (about 3 minutes)
1. Salvage › **Imports**: **Delete** every import.
2. Run the seed script again. It clears the demo fields and properties and restores the two starting values.
3. Reload `ACME-3` and `ACME-4`: both have no risk values.
4. Start a new Rovo chat, so it doesn't remember the last take.

## Before you upload
- [ ] Shorter than 5:00.
- [ ] No email address, API token, other site or private tab visible.
- [ ] No music, or music you may use. No logos of other companies.
- [ ] YouTube visibility is **Public**. Open the link in a private window to check.
