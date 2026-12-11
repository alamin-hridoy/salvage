# 07 — Codegeist 2026: rules, judging map, submission kit

Source: codegeist2026.devpost.com/rules, read Dec 5, 2026. Re-checked against a PDF of the rules page on Dec 11, 2026: no changes to the facts below, and the extra details are added. **Re-read the rules page before submitting**, because rules can change.

## Key facts
| Item | Value |
|---|---|
| Deadline | **Tue Dec 22, 2026, 12:00 PM PT** = **Wed Dec 23, 02:00 Dhaka**. Registration closes at the same time. |
| Eligibility | Bangladesh isn't on the excluded list (Brazil, Quebec, Russia, Belarus, Crimea, Cuba, Iran, North Korea, Syria, Sudan, Myanmar, other OFAC countries) |
| Newness | A new project, or an existing one rebuilt in Forge after Oct 27, 2026. Needs a Forge manifest and at least 1 Forge module. |
| Required | Forge app integrated with at least one of Jira, Confluence, JSM, Bitbucket, Teamwork Graph or Rovo. **Installation link** for judges. **Detailed setup instructions.** **Public YouTube video under 5 minutes** showing it working. Text description plus a statement on how it meets the technology requirement. Category and bonus picks. English. |
| Categories | **Software Teams:** "Give dev teams the context to ship with confidence. Think smarter code reviews, deployment awareness, issue triage that actually understands what matters." **Business Teams:** marketing, sales, HR, finance, support or legal. **Specialized Industries:** healthcare, finance, manufacturing, automotive or other fields. The Sponsor can move an entry to another category or bonus. |
| Prizes | 1st $15,000 · 2nd $8,000 · 3rd $5,000, per category. Bonuses $1,500 × 6 winners each. |
| Bonus tests | **Best Agents:** uses `rovo:agent` or `rovo:agentConnector`, or has reusable `rovo:skill`/`rovo:action` modules that other agents can call as tools (module names as the rules give them; not checked against Forge docs). **Best MCP App:** exposes tools through `rovo:mcp`, "can also be combined with open-source skill.md files which users can add to their third party agents." **Teamwork Graph:** connects or consumes data. **Best Marketplace Published App:** published **or submitted for listing**, with the listing link or review ticket. |
| Prize cap | At most one Grand Prize and one Bonus Prize per submission |
| Participation prize | Atlassian swag pack for the first 300 eligible submissions, up to 4 people each. Submitting early helps. |
| Judging | Stage 1 pass/fail (fits the theme, uses required APIs). Stage 2: five criteria at 20% each: Technological Implementation, Design, Potential Impact, Innovation/Idea, Presentation. Jan 5–Feb 3, 2027. Winners around Feb 15, 2027. Judges can be Atlassian staff or outside people. |
| Tie-break | Highest score on the first criterion wins (Technological Implementation), then the next, in the order listed. Then a judges' vote. |
| Drafts and edits | You can save a draft on Devpost before the deadline. **A draft isn't entered until you click Submit** (Devpost newsletter, Dec 10). After the deadline the submission can't change, except to remove infringing material or personal data when the Sponsor allows it. |
| Video rules | Under 5 minutes, because judges don't have to watch past 5:00. Public on YouTube. Shows the app working. No third-party trademarks or copyrighted music without permission. |
| Winner paperwork | Affidavit and tax forms (W-8BEN for non-US residents) are due within 10 business days of being sent. Prizes are paid within 60 days of receipt. |
| Competition | Community repos mention 5,000+ registrants by late November. The rules page showed 9,477 participants on Dec 11. |

**Our bonus eligibility:**
- Best Agents (`rovo:agent`): primary.
- Best MCP App (`rovo:mcp`): cheap add-on.
- Best Marketplace Published App: submit the listing in M7.

You can win at most one bonus, but being eligible for three raises the odds.

Optional, not decided: the rules say an MCP entry can include an open-source `skill.md` for third-party agents. That would be a small add for the MCP bonus.

**Category:** **Apps for Software Teams.** The category descriptions are now known (see Key facts). Business Teams covers marketing, sales, HR, finance, support and legal, so it doesn't fit admin/ops tooling better. The Software Teams text is about dev teams, so the pitch should tie the restored data to what dev teams use in Jira, such as triage fields and risk ratings on issues.

## Judging map (what each criterion needs to see)
| Criterion | Evidence we show |
|---|---|
| Technological Implementation | Real dry run, apply and rollback with drift detection on 183 cells. Forge SQL, a queue with 900-second consumers, 429 handling, a differential test against an independent oracle. Not a single hardcoded path: the fixture has 8 error types. |
| Design | One admin page with five tabs, clear status colours, an error-group drill-down, a confirm modal, a progress bar. Works without Rovo; the agent makes it faster. |
| Potential Impact | The Data Center end-of-life dates. JCMA skips app data without a vendor path (Atlassian docs). Partners do this by hand today. Name the audience: site admins plus solution partners. |
| Innovation/Idea | Not "another CSV importer". Data Center-side export recipes, identity translation (IDs, users, options), issue properties as a target, rollback, and an agent that can draft but never write. |
| Presentation | A video with a human story first, a working demo end to end, and the safety story at the end. A clean Devpost page with screenshots. |

## Video script (target 4:30, hard limit under 5:00)
| Time | Scene | Say (short) |
|---|---|---|
| 0:00 | Title card, then a Jira issue with empty "Risk level" | "Acme moved to Jira Cloud. Their risk-register app had no cloud version, so 4 years of risk ratings stayed behind in the old database." |
| 0:20 | Salvage › Recipes: pick PostgreSQL + customFieldValuesWide, copy SQL | "Salvage writes the read-only SQL to pull that data out of Data Center, plus the ID and user maps that make it usable." |
| 0:45 | Imports: upload the export + 2 maps; the profile view | "Upload the export. Salvage profiles every column…" |
| 1:10 | Rovo chat: "Map my latest import to Jira fields" | "…and the Salvage agent drafts the mapping. It noticed 'Critical' isn't an option in Cloud and proposed mapping it to 'Severe'." |
| 1:50 | Approve mapping (diff view) | "The agent can only draft. A human approves." |
| 2:05 | Dry run results: 183 OK, 21 errors, 2 conflicts | "Nothing has changed yet. Here's exactly what would happen." |
| 2:30 | Ask Rovo: "Why did rows fail?" | Agent groups by code and gives fixes. |
| 3:00 | Apply with progress bar; open ACME-4 | "Apply writes 183 changes with notifications off. Every old value is snapshotted." |
| 3:30 | Edit ACME-3 by hand, then roll back | "Rollback restores everything, except values people changed afterwards. Those are flagged as drift, not overwritten." |
| 4:05 | Audit tab; slide: runs on Atlassian, no egress, agent can't write, MCP tools read-only | "Everything stays on Atlassian, with a full audit trail." |
| 4:25 | End card | "Salvage: get your app data back." |

Devpost's demo-video advice (newsletter, Dec 10, 2026):
- Judges often can't run your app, so the video is how they find out it works.
- In the first few seconds, say what you built and who it's for.
- Then show it working with realistic data, not placeholder text. For us that means the invented Acme fixtures, never real customer data.

Recording tips:
- Record at 1080p.
- Use a big font zoom.
- Use your own voice and no music, or royalty-free music you have rights to.
- Use only invented demo data.

## Devpost text (template)
- **Inspiration:** Data Center end of life. JCMA leaves app data behind when no vendor path exists. Admins re-type it or pay for scripts.
- **What it does:** Recipes → upload → map (or ask the agent) → dry run → apply → rollback. Issue properties and identity translation.
- **How we built it:** Forge (Custom UI admin page, Forge SQL, async events with 900-second consumers), Rovo agent with 8 actions, `rovo:mcp` read-only tools, TypeScript. A differential test against an independent oracle.
- **Challenges:** Forge payload limits (chunked uploads), rate limits, drift-safe rollback, keeping the agent unable to write.
- **Accomplishments, what we learned, what's next:** more field types (cascade, versions), Active Objects-specific recipes for popular retired apps, partner mode.
- **Technology requirement statement:** "Salvage is a Forge app (manifest + jira:adminPage, rovo:agent, action, rovo:mcp, consumer, scheduledTrigger, sql modules) integrated with Jira Cloud REST APIs and Rovo."
- **Bonus:** Best Agents (primary) · Best MCP App · Best Marketplace Published App (listing link or review ticket).

## Judge setup instructions (template)
1. Install: <installation link>. Your site needs Jira. Rovo is optional; without it, everything except the agent works.
2. Download the demo pack (link to the repo `fixtures/` + `scripts/seed-demo.ts`). Or use the built-in **"Load demo data"** button on the Imports tab, which seeds the fixture rows into a new job (it doesn't create Jira fields).
3. To see the full flow on your own site, run the seed script: Node 22, env vars, one command. It creates the ACME/OPS projects and 5 fields.
4. Steps to try: Imports → New → upload the 3 files → Mapping → "Suggest" (or ask Salvage Assistant in Rovo) → Approve → Dry run → Apply → Rollback.
5. Expected numbers: 183 OK, 13 NOOP, 26 SKIP, 21 ERROR, 2 CONFLICT.

**Install link longevity:** deploy to the **production** environment and keep it deployed through Feb 3, 2027. Demo sites expire after 90 days, which is fine, but the judges' installs use the production deployment. The first production deploy and the distribution link come at the end of M5. M7 redeploys the hardened build.

## Marketplace listing (M7)
- **Partner profile:** create it on the Marketplace partner portal, under your name or a sole-trader brand. A custom-domain email meets the partner email requirement.
- **App setup:**
  - Free payment model.
  - Forge app linked from the developer console.
  - Production deployment.
  - Sharing/distribution enabled.
- **Listing assets:**
  - Logo.
  - 3 highlights with screenshots: dry run, rollback, agent.
  - Short description.
  - Documentation URL (repo README or GitHub Pages).
  - Support URL or email.
  - **Privacy policy URL** (template below).
- **Submit:** submit for approval and **save the review ticket link** for Devpost. Review can take several business days, but the bonus only needs the submission.

### Privacy policy template (fill and host)
> **Salvage privacy policy.**
>
> Salvage is a Forge app that runs on Atlassian's infrastructure. It processes Jira issue data and the files an administrator uploads, only to carry out imports and rollbacks that the administrator starts.
>
> Data is stored in Forge hosted storage in the customer's Atlassian cloud. It is not sent to any other service. Uploaded rows, plans and snapshots are deleted automatically 30 days after the last run, or immediately when an administrator deletes the import. Audit records (counts, hashes and timestamps) are kept for the life of the installation.
>
> The app doesn't use cookies, trackers or third-party analytics.
>
> Contact: <email>.
