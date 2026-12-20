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
- Best Agents (`rovo:agent`): the only target. `rovo:mcp` and the Marketplace listing were cut on 2026-12-11 (ADR-008).

**Category:** **Apps for Software Teams.** The category descriptions are now known (see Key facts). Business Teams covers marketing, sales, HR, finance, support and legal, so it doesn't fit admin/ops tooling better. The Software Teams text is about dev teams, so the pitch should tie the restored data to what dev teams use in Jira, such as triage fields and risk ratings on issues.

## Judging map (what each criterion needs to see)
| Criterion | Evidence we show |
|---|---|
| Technological Implementation | Real dry run, apply and rollback with drift detection on 183 cells. Forge SQL, a queue with 900-second consumers, 429 handling, a differential test against an independent oracle. Not a single hardcoded path: the fixture has 8 error types. |
| Design | One admin page with four tabs, clear status colours, an error-group drill-down, a confirm modal, a progress bar. Works without Rovo; the agent makes it faster. |
| Potential Impact | The Data Center end-of-life dates. JCMA skips app data without a vendor path (Atlassian docs). Partners do this by hand today. Name the audience: site admins plus solution partners. |
| Innovation/Idea | Not "another CSV importer". Data Center-side export recipes, identity translation (IDs, users, options), issue properties as a target, rollback, and an agent that can draft but never write. |
| Presentation | A video with a human story first, a working demo end to end, and the safety story at the end. A clean Devpost page with screenshots. |

## Video
Script, clicks and reset steps: [09-VIDEO-SHOT-LIST.md](09-VIDEO-SHOT-LIST.md).

Devpost's demo-video advice (newsletter, Dec 10, 2026):
- Judges often can't run your app, so the video is how they find out it works.
- In the first few seconds, say what you built and who it's for.
- Then show it working with realistic data, not placeholder text. For us that means the invented Acme fixtures, never real customer data.

Recording tips:
- Record at 1080p.
- Use a big font zoom.
- Use your own voice and no music, or royalty-free music you have rights to.
- Use only invented demo data.

## Devpost text and judge instructions
Ready to paste: [10-DEVPOST.md](10-DEVPOST.md). The README holds the same steps.

**Install link longevity:** deploy to the **production** environment and keep it deployed through Feb 3, 2027. Demo sites expire after 90 days, which is fine, but the judges' installs use the production deployment. The first production deploy was on 2026-12-20 (2.0.0). The hardened build still has to follow, then the link.

## Marketplace listing
Cut on 2026-12-11 (ADR-008). If it comes back later:
- Create the partner profile, logo, screenshots and support contact.
- The privacy policy is [PRIVACY.md](../PRIVACY.md).
- Atlassian requires apps that store personal data to report the account IDs regularly (FORGE-NOTES V46). Salvage stores names, emails and account IDs and doesn't report yet.
- Apps submitted to the Marketplace can't use an installation link (FORGE-NOTES V16). Wait until the judging is over.
