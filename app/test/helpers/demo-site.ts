import type { FieldContext, FieldKind, FieldSnapshot, SiteField } from '../../src/core/fields/field';
import type { Json } from '../../src/core/json';
import type { Mapping } from '../../src/core/mapping/schema';
import type { IssueState, JiraState, LookupMaps } from '../../src/core/plan/plan';
import { readFixture } from './csv';

/**
 * The seeded demo site from fixtures/README.md, in memory. Deliberately written from that
 * description, not from `oracle.py`, so the differential test compares two independent readings.
 */
export const FIELD = {
  riskLevel: 'customfield_10050',
  riskOwner: 'customfield_10051',
  reviewDate: 'customfield_10052',
  riskScore: 'customfield_10053',
  notes: 'customfield_10054',
} as const;

export const ACME = '10000';
export const OPS = '10001';
export const TASK = '10002';
export const EPIC = '10003';
export const ADMIN = { accountId: 'acc-admin', displayName: 'Demo Admin', email: 'admin@example.com' };
export const PROPERTY_KEY = 'salvage.riskRegister';

const option = (id: string, value: string) => ({ id, value, disabled: false });
export const RISK_OPTIONS = [option('1', 'Low'), option('2', 'Medium'), option('3', 'High'), option('4', 'Severe')];

const everywhere: FieldContext = { id: '900', global: true, projectIds: [], anyIssueType: true, issueTypeIds: [], options: [] };
const snapshot = (id: string, name: string, kind: FieldKind, contexts: FieldContext[] = [everywhere]): FieldSnapshot => ({ id, name, kind, contexts });

export const SNAPSHOTS: FieldSnapshot[] = [
  // Jira no longer lets anyone delete a global context, so the seed script limits it to Epics.
  snapshot(FIELD.riskLevel, 'Risk level', 'option', [
    { id: '901', global: true, projectIds: [], anyIssueType: false, issueTypeIds: [EPIC], options: [] },
    { id: '902', global: false, projectIds: [ACME], anyIssueType: true, issueTypeIds: [], options: RISK_OPTIONS },
  ]),
  snapshot(FIELD.riskOwner, 'Risk owner', 'user'),
  snapshot(FIELD.reviewDate, 'Review date', 'date'),
  snapshot(FIELD.riskScore, 'Risk score', 'number'),
  snapshot(FIELD.notes, 'Mitigation notes', 'paragraph'),
];

const system = (id: string, name: string, kind: FieldKind | null): SiteField => ({ id, name, custom: false, kind, typeName: id });
export const SITE_FIELDS: SiteField[] = [
  system('summary', 'Summary', 'text'),
  system('description', 'Description', 'paragraph'),
  system('duedate', 'Due date', 'date'),
  system('assignee', 'Assignee', 'user'),
  system('labels', 'Labels', 'labels'),
  system('status', 'Status', null),
  ...SNAPSHOTS.map((f) => ({ id: f.id, name: f.name, custom: true, kind: f.kind, typeName: f.kind })),
  { id: 'customfield_10099', name: 'Sprint', custom: true, kind: null, typeName: 'gh-sprint' },
];

/** fixtures/README.md "Mapping the expectations assume". */
export const DEMO_MAPPING: Mapping = {
  version: 1,
  locator: { mode: 'dcIssueId', column: 'issue_id', lookup: 'issueIdMap' },
  emptyCell: 'skip',
  targets: [
    {
      column: 'risk_level',
      target: { kind: 'field', fieldId: FIELD.riskLevel },
      transform: { type: 'option', caseInsensitive: true, optionMap: { Critical: 'Severe' } },
    },
    { column: 'owner', target: { kind: 'field', fieldId: FIELD.riskOwner }, transform: { type: 'user', lookup: 'userMap' } },
    { column: 'review_date', target: { kind: 'field', fieldId: FIELD.reviewDate }, transform: { type: 'date', format: 'dd/MM/yyyy' } },
    { column: 'score', target: { kind: 'field', fieldId: FIELD.riskScore }, transform: { type: 'number' } },
    { column: 'notes', target: { kind: 'field', fieldId: FIELD.notes }, transform: { type: 'text' } },
    {
      column: 'parent_risk_id',
      target: { kind: 'property', propertyKey: PROPERTY_KEY, path: 'parentRisk', mode: 'merge' },
      transform: { type: 'issueRef', lookup: 'issueIdMap' },
    },
    {
      column: null,
      target: { kind: 'property', propertyKey: PROPERTY_KEY, path: 'migratedFrom', mode: 'merge' },
      transform: { type: 'constant', value: 'Risk Register DC 4.2' },
    },
  ],
};

export function demoIssues(): Map<string, IssueState> {
  const issue = (key: string, n: number, projectId: string, fields: Record<string, Json> = {}): [string, IssueState] => [
    key,
    { id: String(50_000 + n), key, projectId, issueTypeId: TASK, fields, properties: {} },
  ];
  const issues = new Map(Array.from({ length: 30 }, (_, i) => issue(`ACME-${i + 1}`, i + 1, ACME)));
  issues.set(...issue('ACME-1', 1, ACME, { [FIELD.riskLevel]: { self: 'https://x', id: '1', value: 'Low' } }));
  issues.set(...issue('ACME-2', 2, ACME, { [FIELD.riskScore]: 7 }));
  issues.set(...issue('OPS-1', 900, OPS));
  return issues;
}

export function demoJira(issues = demoIssues()): JiraState {
  return {
    issue: (key) => issues.get(key) ?? null,
    user: (email) => (email === ADMIN.email ? { kind: 'found', ...ADMIN } : { kind: 'unknown' }),
  };
}

export function demoLookups(): LookupMaps {
  const pairs = (name: string) => readFixture(name).rows.map(([from = '', to = '']) => [from, to] as const);
  return {
    issueIdMap: new Map(pairs('issue-id-map.csv')),
    userMap: new Map(pairs('user-map.csv').map(([from, to]) => [from.toLowerCase(), to.replace('{{ADMIN_EMAIL}}', ADMIN.email)])),
  };
}
