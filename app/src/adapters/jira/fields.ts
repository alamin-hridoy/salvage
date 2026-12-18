import { route, type Route } from '@forge/api';
import { z } from 'zod';
import { fieldKind, fieldTypeName, type FieldContext, type FieldSnapshot, type SiteField } from '../../core/fields/field';
import type { JiraClient } from './client';

/** Fields, contexts and options (FORGE-NOTES V10, V12). These calls need a Jira admin, so they run as the user. */

const Schema = z.object({ type: z.string().optional(), system: z.string().optional(), custom: z.string().optional() });
const Fields = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    custom: z.boolean().optional(),
    schema: Schema.optional(),
    scope: z.object({ type: z.string().optional() }).optional(),
  }),
);

export async function listFields(client: JiraClient): Promise<SiteField[]> {
  const fields = await client.get(route`/rest/api/3/field`, Fields);
  return fields
    .map((f) => ({
      id: f.id,
      name: f.name,
      custom: f.custom ?? false,
      kind: fieldKind(f.schema, f.scope?.type === 'PROJECT'),
      typeName: fieldTypeName(f.schema),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

const page = <T extends z.ZodType>(item: T) => z.object({ values: z.array(item), isLast: z.boolean().optional() });

async function allPages<T extends z.ZodType>(client: JiraClient, item: T, path: (startAt: number) => Route): Promise<z.infer<T>[]> {
  const all: z.infer<T>[] = [];
  for (;;) {
    const result = await client.get(path(all.length), page(item));
    all.push(...result.values);
    if (result.isLast !== false || result.values.length === 0) return all;
  }
}

const Context = z.object({ id: z.string(), isGlobalContext: z.boolean(), isAnyIssueType: z.boolean() });
const ProjectMapping = z.object({ contextId: z.string(), projectId: z.string().optional() });
const IssueTypeMapping = z.object({ contextId: z.string(), issueTypeId: z.string().optional() });
/** `optionId` is set only on the second level of cascading lists, which Salvage doesn't support. */
const Option = z.object({ id: z.string(), value: z.string(), disabled: z.boolean().optional(), optionId: z.string().optional() });

async function readContexts(client: JiraClient, field: SiteField): Promise<FieldContext[]> {
  const { id } = field;
  const [contexts, projects, issueTypes] = await Promise.all([
    allPages(client, Context, (at) => route`/rest/api/3/field/${id}/context?startAt=${at}&maxResults=50`),
    allPages(client, ProjectMapping, (at) => route`/rest/api/3/field/${id}/context/projectmapping?startAt=${at}&maxResults=50`),
    allPages(client, IssueTypeMapping, (at) => route`/rest/api/3/field/${id}/context/issuetypemapping?startAt=${at}&maxResults=50`),
  ]);
  return Promise.all(
    contexts.map(async (context): Promise<FieldContext> => {
      const options =
        field.kind === 'option'
          ? await allPages(client, Option, (at) => route`/rest/api/3/field/${id}/context/${context.id}/option?startAt=${at}&maxResults=100`)
          : [];
      return {
        id: context.id,
        global: context.isGlobalContext,
        projectIds: projects.flatMap((p) => (p.contextId === context.id && p.projectId !== undefined ? [p.projectId] : [])),
        anyIssueType: context.isAnyIssueType,
        issueTypeIds: issueTypes.flatMap((t) => (t.contextId === context.id && t.issueTypeId !== undefined ? [t.issueTypeId] : [])),
        options: options.filter((o) => o.optionId === undefined).map((o) => ({ id: o.id, value: o.value, disabled: o.disabled ?? false })),
      };
    }),
  );
}

/** Everything a run needs to know about its mapped fields (ADR-010). Unsupported fields are left out. */
export async function readSnapshots(client: JiraClient, fields: readonly SiteField[]): Promise<FieldSnapshot[]> {
  const snapshots = await Promise.all(
    fields.map(async (field): Promise<FieldSnapshot[]> => {
      if (field.kind === null) return [];
      return [{ id: field.id, name: field.name, kind: field.kind, contexts: field.custom ? await readContexts(client, field) : null }];
    }),
  );
  return snapshots.flat();
}
