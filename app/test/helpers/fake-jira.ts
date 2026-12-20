import type { Json } from '../../src/core/json';
import type { IssueState } from '../../src/core/plan/plan';
import { ADMIN, demoIssues, SNAPSHOTS } from './demo-site';

export interface JiraCall {
  actor: 'user' | 'app';
  method: string;
  path: string;
  query: string;
  body: unknown;
}

interface Failure {
  status: number;
  retryAfter?: string;
  match?: RegExp;
  method?: string;
  body?: unknown;
  /** Jira makes the change, then the answer gets lost. */
  afterwards?: boolean;
}

const NO_CONTENT = Symbol('204');

const CUSTOM: Record<string, string> = { option: 'select', user: 'userpicker', date: 'datepicker', number: 'float', paragraph: 'textarea' };

/** Answers the Jira endpoints Salvage uses, in the shapes of Atlassian's OpenAPI spec, from the seeded demo site. */
export class FakeJira {
  calls: JiraCall[] = [];
  issues = demoIssues();
  /** Status codes to answer first, before the real answer. */
  failures: Failure[] = [];
  /** Whether the app may turn notifications off. */
  quiet = true;
  /** Runs before every request that changes an issue. */
  onWrite: (() => Promise<unknown>) | null = null;

  reset(): void {
    this.calls = [];
    this.issues = demoIssues();
    this.failures = [];
    this.quiet = true;
    this.onWrite = null;
  }

  private find(idOrKey: string): IssueState | undefined {
    return this.issues.get(idOrKey) ?? [...this.issues.values()].find((i) => i.id === idOrKey);
  }

  /** A person editing the issue in Jira. */
  edit(key: string, fields: Record<string, Json>): void {
    const issue = this.issues.get(key);
    if (issue !== undefined) this.issues.set(key, { ...issue, fields: { ...issue.fields, ...fields } });
  }

  /** The form Jira returns a written value in: with names, links and generated IDs. */
  private stored(fieldId: string, value: Json): Json {
    const field = SNAPSHOTS.find((f) => f.id === fieldId);
    if (value === null || field === undefined) return value;
    if (field.kind === 'option') {
      const id = (value as { id: string }).id;
      return { self: 'https://x', id, value: field.contexts?.flatMap((c) => c.options).find((o) => o.id === id)?.value ?? '?' };
    }
    if (field.kind === 'user') return { ...(value as Record<string, Json>), displayName: ADMIN.displayName };
    if (field.kind === 'paragraph') {
      const doc = value as { content: Record<string, Json>[] };
      return { ...doc, content: doc.content.map((node, i) => ({ ...node, attrs: { localId: `n${i}` } })) };
    }
    return value;
  }

  private change(method: string, path: string, body: unknown): typeof NO_CONTENT | undefined {
    const match = /^\/rest\/api\/3\/issue\/([\w-]+)(?:\/properties\/([\w.-]+))?$/.exec(path);
    const issue = this.find(match?.[1] ?? '');
    if (match === null || issue === undefined) return undefined;
    const property = match[2];
    if (property === undefined) {
      if (method !== 'PUT') return undefined;
      const { fields } = body as { fields: Record<string, Json> };
      this.edit(issue.key, Object.fromEntries(Object.entries(fields).map(([id, value]) => [id, this.stored(id, value)])));
      return NO_CONTENT;
    }
    const others = Object.fromEntries(Object.entries(issue.properties).filter(([key]) => key !== property));
    if (method === 'DELETE' && !(property in issue.properties)) return undefined;
    this.issues.set(issue.key, { ...issue, properties: method === 'DELETE' ? others : { ...others, [property]: body as Json } });
    return NO_CONTENT;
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
      const found = issueIdsOrKeys.flatMap((key) => this.find(key) ?? []);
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
    if (method === 'GET' && path === '/rest/api/3/mypermissions') return { permissions: { ADMINISTER: { havePermission: false }, ADMINISTER_PROJECTS: { havePermission: this.quiet } } };
    if (method === 'GET' && path === '/rest/api/3/user/bulk') return all(url.searchParams.getAll('accountId').map((accountId) => ({ accountId, displayName: `Name of ${accountId}` })));
    return undefined;
  }

  async request(actor: 'user' | 'app', path: string, init: { method?: string; body?: string } = {}) {
    const url = new URL(path, 'https://demo.atlassian.net');
    const method = init.method ?? 'GET';
    const body: unknown = init.body === undefined ? undefined : JSON.parse(init.body);
    this.calls.push({ actor, method, path: url.pathname, query: url.search, body });
    const writes = method === 'PUT' || method === 'DELETE';
    if (writes) await this.onWrite?.();
    const failure = this.failures.findIndex((f) => (f.match?.test(url.pathname) ?? true) && (f.method ?? method) === method);
    if (failure >= 0) {
      const [found] = this.failures.splice(failure, 1);
      if (found?.afterwards === true) this.change(method, url.pathname, body);
      const headers = new Headers(found?.retryAfter === undefined ? {} : { 'Retry-After': found.retryAfter });
      return { ok: false, status: found?.status ?? 500, headers, json: () => Promise.resolve(found?.body ?? {}) };
    }
    const answer = writes ? this.change(method, url.pathname, body) : this.answer(method, url, body);
    if (answer === NO_CONTENT) return { ok: true, status: 204, headers: new Headers(), json: () => Promise.reject(new SyntaxError('no body')) };
    const status = answer === undefined ? 404 : 200;
    return { ok: status === 200, status, headers: new Headers(), json: () => Promise.resolve(answer ?? {}) };
  }
}

/** Stand-in for the `route` template tag: encodes parameters as @forge/api does. */
export const fakeRoute = (strings: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: strings }, ...values.map((v) => (v instanceof URLSearchParams ? v.toString() : encodeURIComponent(String(v)))));
