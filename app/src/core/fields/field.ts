/** The Jira field types Salvage can write in v1 (SPEC §3). */
export const FIELD_KINDS = ['text', 'paragraph', 'number', 'date', 'datetime', 'option', 'labels', 'user', 'url'] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export interface SiteField {
  id: string;
  name: string;
  custom: boolean;
  /** Null when Salvage can't write this field yet; the UI lists it as "not supported yet". */
  kind: FieldKind | null;
  /** Short type name for people, e.g. `select` or `cascadingselect`. */
  typeName: string;
}

export interface FieldOption {
  id: string;
  value: string;
  disabled: boolean;
}

export interface FieldContext {
  id: string;
  /** Applies to every project that no other context of this field names. */
  global: boolean;
  projectIds: string[];
  anyIssueType: boolean;
  issueTypeIds: string[];
  /** Empty for field kinds without options. */
  options: FieldOption[];
}

/** What a run needs to know about a mapped field, read once when the run starts (ADR-010). */
export interface FieldSnapshot {
  id: string;
  name: string;
  kind: FieldKind;
  /** Null for system fields, which have no contexts and apply everywhere. */
  contexts: FieldContext[] | null;
}

export interface RawFieldSchema {
  type?: string | undefined;
  system?: string | undefined;
  custom?: string | undefined;
}

const CUSTOM_TYPE_PREFIX = 'com.atlassian.jira.plugin.system.customfieldtypes:';

const CUSTOM_KINDS: Readonly<Record<string, FieldKind>> = {
  textfield: 'text',
  textarea: 'paragraph',
  float: 'number',
  datepicker: 'date',
  datetime: 'datetime',
  select: 'option',
  radiobuttons: 'option',
  labels: 'labels',
  userpicker: 'user',
  url: 'url',
};

const SYSTEM_KINDS: Readonly<Record<string, FieldKind>> = {
  summary: 'text',
  description: 'paragraph',
  environment: 'paragraph',
  duedate: 'date',
  labels: 'labels',
  assignee: 'user',
  reporter: 'user',
};

function own<T>(table: Readonly<Record<string, T>>, key: string): T | null {
  return Object.hasOwn(table, key) ? (table[key] ?? null) : null;
}

/** Maps a Jira field schema to a supported kind, or null. Fields owned by one team-managed project aren't supported. */
export function fieldKind(schema: RawFieldSchema | undefined, projectScoped = false): FieldKind | null {
  if (schema === undefined || projectScoped) return null;
  if (schema.custom !== undefined) {
    return schema.custom.startsWith(CUSTOM_TYPE_PREFIX) ? own(CUSTOM_KINDS, schema.custom.slice(CUSTOM_TYPE_PREFIX.length)) : null;
  }
  return schema.system === undefined ? null : own(SYSTEM_KINDS, schema.system);
}

export function fieldTypeName(schema: RawFieldSchema | undefined): string {
  if (schema?.custom !== undefined) return schema.custom.slice(schema.custom.lastIndexOf(':') + 1);
  return schema?.system ?? schema?.type ?? 'unknown';
}

/**
 * The context that applies to an issue, or null if the field doesn't apply to it. Contexts naming
 * the project win over the global one. A project can have several, split by issue type (CHANGE-3082).
 * If none of them covers the issue type, Jira falls back to the global context (FORGE-NOTES V47).
 */
export function contextFor(contexts: readonly FieldContext[], projectId: string, issueTypeId: string): FieldContext | null {
  const fits = contexts.filter((c) => c.anyIssueType || c.issueTypeIds.includes(issueTypeId));
  return fits.find((c) => c.projectIds.includes(projectId)) ?? fits.find((c) => c.global) ?? null;
}

/** Every option of a field across its contexts, first occurrence of each ID. */
export function allOptions(contexts: readonly FieldContext[]): FieldOption[] {
  const byId = new Map<string, FieldOption>();
  for (const context of contexts) {
    for (const option of context.options) if (!byId.has(option.id)) byId.set(option.id, option);
  }
  return [...byId.values()];
}
