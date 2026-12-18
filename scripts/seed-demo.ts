/**
 * Creates the demo-site state described in fixtures/README.md. Laptop only; never part of the app.
 *
 *   JIRA_BASE_URL=https://your-site.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=… node scripts/seed-demo.ts
 *
 * Needs Node 22.18+ (runs TypeScript directly) and a Jira admin. Safe to run again: it re-uses its
 * projects, fields and issues, and puts the demo fields back to the starting state. It only ever
 * touches projects with the exact names below, and it never prints the token or the email.
 * API facts: docs/FORGE-NOTES.md V25–V28.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const PROJECTS = [
  { key: 'ACME', name: 'Acme (Salvage demo)', issues: 30 },
  { key: 'OPS', name: 'Acme Operations (Salvage demo)', issues: 1 },
] as const;
const PROJECT_TEMPLATE = 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic'; // company-managed
const TYPES = 'com.atlassian.jira.plugin.system.customfieldtypes:';
const FIELDS = [
  { name: 'Risk level', type: 'select', searcher: 'multiselectsearcher' },
  { name: 'Risk owner', type: 'userpicker', searcher: 'userpickergroupsearcher' },
  { name: 'Review date', type: 'datepicker', searcher: 'daterange' },
  { name: 'Risk score', type: 'float', searcher: 'exactnumber' },
  { name: 'Mitigation notes', type: 'textarea', searcher: 'textsearcher' },
] as const;
const DESCRIPTION = 'Salvage demo field';
const OPTIONS = ['Low', 'Medium', 'High', 'Severe'];
const PROPERTY_KEY = 'salvage.riskRegister';
const SUMMARIES = [
  'Review vendor contract terms', 'Test the backup restore', 'Replace the shared admin account', 'Escalate unpatched gateway', 'Prepare the annual audit',
  'Find a second parts supplier', 'Document the billing handover', 'Renew the office lease', 'Update the visitor policy', 'Classify unknown alerts',
  'Plan the change freeze', 'Set data retention rules', 'Rehearse the ransomware plan', 'Encrypt all laptops', 'Add a second hosting region',
  'Write the two-step recovery plan', 'Update printer firmware', 'Move the payroll cut-off', 'Offboard contractors on time', 'Repair the badge reader',
  'Replace the expired TLS certificate', 'List unapproved IT tools', 'Reduce vendor lock-in', 'Fix double-booked rooms', 'Clean up wiki permissions',
  'Practise a release rollback', 'Retire stale dashboards', 'Run phishing training', 'Patch the build agents', 'Store audit evidence safely',
];

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (value === undefined || value === '') {
    console.error(`Set ${name} first. Usage is at the top of scripts/seed-demo.ts.`);
    process.exit(1);
  }
  return value;
}

const base = new URL(env('JIRA_BASE_URL'));
if (base.protocol !== 'https:' || !base.hostname.endsWith('.atlassian.net')) {
  console.error('JIRA_BASE_URL must look like https://your-site.atlassian.net');
  process.exit(1);
}
const auth = `Basic ${Buffer.from(`${env('JIRA_EMAIL')}:${env('JIRA_API_TOKEN')}`).toString('base64')}`;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function jira<T = unknown>(method: string, path: string, body?: Json): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(new URL(path, base), {
      method,
      headers: { Authorization: auth, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 429 && attempt <= 5) {
      const seconds = Number(response.headers.get('Retry-After') ?? 2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, Math.min(seconds, 60) * 1000));
      continue;
    }
    const text = await response.text();
    if (!response.ok) throw new HttpError(response.status, `${method} ${path} → ${response.status} ${text.slice(0, 300)}`);
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }
}

async function orNull<T>(request: Promise<T>, ...statuses: number[]): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof HttpError && statuses.includes(error.status)) return null;
    throw error;
  }
}

async function pages<T>(path: string): Promise<T[]> {
  const all: T[] = [];
  for (;;) {
    const page = await jira<{ values: T[]; isLast?: boolean }>('GET', `${path}${path.includes('?') ? '&' : '?'}startAt=${all.length}&maxResults=50`);
    all.push(...page.values);
    if (page.isLast !== false || page.values.length === 0) return all;
  }
}

interface Project {
  id: string;
  key: string;
  name: string;
  simplified: boolean;
  issueTypes: { id: string; name: string; subtask: boolean }[];
}

async function ensureProject(wanted: (typeof PROJECTS)[number], leadAccountId: string): Promise<Project> {
  const read = () => orNull(jira<Project>('GET', `/rest/api/3/project/${wanted.key}`), 404);
  let project = await read();
  if (project === null) {
    await jira('POST', '/rest/api/3/project', {
      key: wanted.key,
      name: wanted.name,
      projectTypeKey: 'software',
      projectTemplateKey: PROJECT_TEMPLATE,
      leadAccountId,
      assigneeType: 'UNASSIGNED',
      description: 'Invented data for the Salvage demo.',
    });
    project = await read();
  }
  if (project === null) throw new Error(`Project ${wanted.key} was created but can't be read.`);
  // Never touch a real project that happens to use the same key.
  if (project.name !== wanted.name) throw new Error(`Project ${wanted.key} exists with another name. Use a site without it.`);
  if (project.simplified) throw new Error(`Project ${wanted.key} is team-managed; the demo needs a company-managed one.`);
  return project;
}

function issueType(project: Project, name: string): string {
  const type = project.issueTypes.find((t) => t.name === name && !t.subtask);
  if (type === undefined) throw new Error(`Project ${project.key} has no ${name} issue type.`);
  return type.id;
}

async function ensureFields(): Promise<Map<string, string>> {
  const existing = await jira<{ id: string; name: string; schema?: { custom?: string } }[]>('GET', '/rest/api/3/field');
  const ids = new Map<string, string>();
  for (const field of FIELDS) {
    const matches = existing.filter((f) => f.name === field.name && f.schema?.custom === `${TYPES}${field.type}`);
    if (matches.length > 1) throw new Error(`The site has ${matches.length} fields named "${field.name}". Delete the extra ones first.`);
    const id =
      matches[0]?.id ??
      (
        await jira<{ id: string }>('POST', '/rest/api/3/field', {
          name: field.name,
          description: DESCRIPTION,
          type: `${TYPES}${field.type}`,
          searcherKey: `${TYPES}${field.searcher}`,
        })
      ).id;
    ids.set(field.name, id);
  }
  return ids;
}

interface Context {
  id: string;
  isGlobalContext: boolean;
  isAnyIssueType: boolean;
}

/**
 * "Risk level" must not apply to OPS tasks. Jira no longer lets anyone delete a global context
 * (CHANGE-3019), so the global one is limited to Epics and ACME gets its own.
 */
async function ensureRiskContext(fieldId: string, acme: Project): Promise<Map<string, string>> {
  const path = `/rest/api/3/field/${fieldId}/context`;
  const contexts = await pages<Context>(path);
  const global = contexts.find((c) => c.isGlobalContext);
  if (global?.isAnyIssueType === true) await jira('PUT', `${path}/${global.id}/issuetype`, { issueTypeIds: [issueType(acme, 'Epic')] });

  const mappings = await pages<{ contextId: string; projectId?: string }>(`${path}/projectmapping`);
  const contextId =
    mappings.find((m) => m.projectId === acme.id)?.contextId ??
    (await jira<{ id: string }>('POST', path, { name: 'Acme risk levels', projectIds: [acme.id], issueTypeIds: [] })).id;

  const options = await pages<{ id: string; value: string }>(`${path}/${contextId}/option`);
  const missing = OPTIONS.filter((value) => !options.some((o) => o.value === value));
  if (missing.length > 0) {
    const created = await jira<{ options: { id: string; value: string }[] }>('POST', `${path}/${contextId}/option`, {
      options: missing.map((value) => ({ value, disabled: false })),
    });
    options.push(...created.options);
  }
  return new Map(options.map((o) => [o.value, o.id]));
}

async function ensureGlobalContext(fieldId: string): Promise<void> {
  const path = `/rest/api/3/field/${fieldId}/context`;
  if ((await pages<Context>(path)).length === 0) await jira('POST', path, { name: 'Default', projectIds: [], issueTypeIds: [] });
}

/** Puts the fields on the projects' screens so they show in the issue view. The API doesn't need this; the video does. */
async function ensureScreens(fieldIds: string[]): Promise<number> {
  let added = 0;
  for (const { key } of PROJECTS) {
    const screens = await pages<{ id: number; name: string }>(`/rest/api/3/screens?queryString=${encodeURIComponent(`${key}:`)}`);
    for (const screen of screens.filter((s) => s.name.startsWith(`${key}:`))) {
      const [tab] = await jira<{ id: number }[]>('GET', `/rest/api/3/screens/${screen.id}/tabs`);
      if (tab === undefined) continue;
      const path = `/rest/api/3/screens/${screen.id}/tabs/${tab.id}/fields`;
      const present = new Set((await jira<{ id: string }[]>('GET', path)).map((f) => f.id));
      for (const fieldId of fieldIds.filter((id) => !present.has(id))) {
        await jira('POST', path, { fieldId });
        added += 1;
      }
    }
  }
  return added;
}

/** Issues are created one at a time so the keys come out as KEY-1, KEY-2, … */
async function ensureIssues(project: Project, count: number): Promise<number> {
  const exists = async (key: string) => (await orNull(jira<{ key: string }>('GET', `/rest/api/3/issue/${key}?fields=summary`), 404))?.key === key;
  const missing: number[] = [];
  for (let n = 1; n <= count; n += 1) if (!(await exists(`${project.key}-${n}`))) missing.push(n);
  for (const n of missing) {
    const { key } = await jira<{ key: string }>('POST', '/rest/api/3/issue', {
      fields: {
        project: { id: project.id },
        issuetype: { id: issueType(project, 'Task') },
        summary: count === 1 ? 'Review the on-call rota' : (SUMMARIES[n - 1] ?? `Risk ${n}`),
      },
    });
    if (key !== `${project.key}-${n}`) {
      throw new Error(`Expected ${project.key}-${n} but Jira created ${key}. An issue was deleted before: delete the project and run this again.`);
    }
  }
  return missing.length;
}

async function resetIssues(ids: Map<string, string>, options: Map<string, string>): Promise<void> {
  const id = (name: string) => {
    const fieldId = ids.get(name);
    if (fieldId === undefined) throw new Error(`No ID for ${name}`);
    return fieldId;
  };
  for (const project of PROJECTS) {
    for (let n = 1; n <= project.issues; n += 1) {
      const key = `${project.key}-${n}`;
      const fields: Record<string, Json> = {
        [id('Risk owner')]: null,
        [id('Review date')]: null,
        [id('Risk score')]: key === 'ACME-2' ? 7 : null,
        [id('Mitigation notes')]: null,
      };
      if (project.key === 'ACME') fields[id('Risk level')] = key === 'ACME-1' ? { id: options.get('Low') ?? '' } : null;
      await jira('PUT', `/rest/api/3/issue/${key}?notifyUsers=false`, { fields });
      await orNull(jira('DELETE', `/rest/api/3/issue/${key}/properties/${PROPERTY_KEY}`), 404);
    }
  }
}

const step = (text: string) => console.log(`• ${text}`);

const { accountId } = await jira<{ accountId: string }>('GET', '/rest/api/3/myself');
const acme = await ensureProject(PROJECTS[0], accountId);
const ops = await ensureProject(PROJECTS[1], accountId);
step(`Projects ready: ${acme.key}, ${ops.key}`);
const ids = await ensureFields();
const options = await ensureRiskContext(ids.get('Risk level') ?? '', acme);
for (const [name, fieldId] of ids) if (name !== 'Risk level') await ensureGlobalContext(fieldId);
step(`Fields ready: ${ids.size}, with ${options.size} risk levels`);
step(`Fields added to project screens: ${await ensureScreens([...ids.values()])}`);
step(`Issues created: ${(await ensureIssues(acme, PROJECTS[0].issues)) + (await ensureIssues(ops, PROJECTS[1].issues))}`);
await resetIssues(ids, options);
step('Starting values set (ACME-1 Risk level = Low, ACME-2 Risk score = 7, everything else empty)');
console.log('\nField IDs:');
for (const [name, fieldId] of ids) console.log(`  ${name}: ${fieldId}`);
