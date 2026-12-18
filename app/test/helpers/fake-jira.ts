import type { IssueState } from '../../src/core/plan/plan';
import { ADMIN, demoIssues, SNAPSHOTS } from './demo-site';

export interface JiraCall {
  actor: 'user' | 'app';
  method: string;
  path: string;
  body: unknown;
}

const CUSTOM: Record<string, string> = { option: 'select', user: 'userpicker', date: 'datepicker', number: 'float', paragraph: 'textarea' };

/** Answers the Jira endpoints Salvage uses, in the shapes of Atlassian's OpenAPI spec, from the seeded demo site. */
export class FakeJira {
  calls: JiraCall[] = [];
  issues = demoIssues();
  /** Status codes to answer first, before the real answer. */
  failures: { status: number; retryAfter?: string; match?: RegExp }[] = [];

  reset(): void {
    this.calls = [];
    this.issues = demoIssues();
    this.failures = [];
  }

  /** Calls that could change something in Jira. Bulk fetch is a read that uses POST. */
  writes(): JiraCall[] {
    return this.calls.filter((c) => c.method !== 'GET' && c.path !== '/rest/api/3/issue/bulkfetch');
  }

  private view(issue: IssueState, fields: readonly string[], properties: readonly string[]) {
    const pick = (from: Readonly<Record<string, unknown>>, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => k in from).map((k) => [k, from[k]]));
    return {
      id: issue.id,
      key: issue.key,
      fields: {
        ...Object.fromEntries(fields.filter((f) => f.startsWith('customfield_')).map((f) => [f, null])),
        ...pick(issue.fields, fields),
        project: { id: issue.projectId, key: 'X' },
        issuetype: { id: issue.issueTypeId },
      },
      properties: pick(issue.properties, properties),
    };
  }

  private answer(method: string, url: URL, body: unknown): unknown {
    const path = url.pathname;
    const all = (values: unknown[]) => ({ startAt: 0, maxResults: 50, total: values.length, isLast: true, values });
    if (method === 'GET' && path === '/rest/api/3/field') {
      return [
        { id: 'summary', name: 'Summary', custom: false, schema: { type: 'string', system: 'summary' } },
        { id: 'status', name: 'Status', custom: false, schema: { type: 'status', system: 'status' } },
        ...SNAPSHOTS.map((f) => ({
          id: f.id,
          name: f.name,
          custom: true,
          schema: { type: 'any', custom: `com.atlassian.jira.plugin.system.customfieldtypes:${CUSTOM[f.kind] ?? f.kind}` },
        })),
      ];
    }
    const context = /^\/rest\/api\/3\/field\/(\w+)\/context(?:\/(.+))?$/.exec(path);
    if (method === 'GET' && context) {
      const contexts = SNAPSHOTS.find((f) => f.id === context[1])?.contexts ?? [];
      if (context[2] === undefined) return all(contexts.map((c) => ({ id: c.id, name: 'c', description: '', isGlobalContext: c.global, isAnyIssueType: c.anyIssueType })));
      if (context[2] === 'projectmapping') {
        return all(contexts.flatMap((c): unknown[] => (c.global ? [{ contextId: c.id, isGlobalContext: true }] : c.projectIds.map((projectId) => ({ contextId: c.id, projectId })))));
      }
      if (context[2] === 'issuetypemapping') {
        return all(contexts.flatMap((c): unknown[] => (c.anyIssueType ? [{ contextId: c.id, isAnyIssueType: true }] : c.issueTypeIds.map((issueTypeId) => ({ contextId: c.id, issueTypeId })))));
      }
      return all(contexts.find((c) => `${c.id}/option` === context[2])?.options ?? []);
    }
    if (method === 'POST' && path === '/rest/api/3/issue/bulkfetch') {
      const { issueIdsOrKeys, fields, properties } = body as { issueIdsOrKeys: string[]; fields: string[]; properties: string[] };
      const found = issueIdsOrKeys.flatMap((key) => this.issues.get(key) ?? []);
      return { issueErrors: [], issues: found.map((i) => this.view(i, fields, properties)) };
    }
    const single = /^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/.exec(path);
    if (method === 'GET' && single) {
      const issue = this.issues.get(single[1] ?? '');
      return issue === undefined ? undefined : this.view(issue, (url.searchParams.get('fields') ?? '').split(','), (url.searchParams.get('properties') ?? '').split(','));
    }
    if (method === 'GET' && path === '/rest/api/3/user/search') {
      const person = { accountId: ADMIN.accountId, accountType: 'atlassian', active: true, displayName: ADMIN.displayName, emailAddress: ADMIN.email };
      return url.searchParams.get('query') === ADMIN.email ? [person] : [];
    }
    return undefined;
  }

  request(actor: 'user' | 'app', path: string, init: { method?: string; body?: string } = {}) {
    const url = new URL(path, 'https://demo.atlassian.net');
    const method = init.method ?? 'GET';
    const body: unknown = init.body === undefined ? undefined : JSON.parse(init.body);
    this.calls.push({ actor, method, path: url.pathname, body });
    const failure = this.failures.findIndex((f) => f.match?.test(url.pathname) ?? true);
    if (failure >= 0) {
      const [{ status, retryAfter } = { status: 500 }] = this.failures.splice(failure, 1);
      return Promise.resolve({ ok: false, status, headers: new Headers(retryAfter === undefined ? {} : { 'Retry-After': retryAfter }), json: () => Promise.resolve({}) });
    }
    const answer = this.answer(method, url, body);
    const status = answer === undefined ? 404 : 200;
    return Promise.resolve({ ok: status === 200, status, headers: new Headers(), json: () => Promise.resolve(answer ?? {}) });
  }
}

/** Stand-in for the `route` template tag: encodes parameters as @forge/api does. */
export const fakeRoute = (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values.map((v) => encodeURIComponent(String(v))));
