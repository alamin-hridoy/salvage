import { z } from 'zod';

/** Inputs of the export recipes (docs/08-DC-EXPORT-RECIPES.md). SQL Server and Oracle were cut (ADR-008). */
export const DIALECTS = ['postgresql', 'mysql'] as const;
export type Dialect = (typeof DIALECTS)[number];

export const RECIPE_KINDS = ['customFieldValuesWide', 'issueIdMap', 'userMap', 'appFieldDiscovery', 'entityProperties', 'aoTableDiscovery'] as const;
export type RecipeKind = (typeof RECIPE_KINDS)[number];

/** An import has at most 50 columns, and the issue ID and key take two. */
export const MAX_FIELDS = 48;
export const MAX_PROJECTS = 100;

/**
 * 05-SECURITY T7. The allowed characters leave out quotes, semicolons and backslashes, so a value
 * can't end the SQL text it's placed in, even before escaping.
 */
const FieldName = z.string().trim().regex(/^[A-Za-z0-9 _.:()/-]{1,255}$/);
const PluginKey = z.string().trim().regex(/^[A-Za-z0-9_.-]{1,255}$/);
const ProjectKey = z.string().trim().regex(/^[A-Z][A-Z0-9_]{0,9}$/);
const PropertyKey = z.string().trim().regex(/^[a-zA-Z0-9._-]{1,255}$/);

const projectKeys = z.array(ProjectKey).min(1).max(MAX_PROJECTS);
const dialect = z.enum(DIALECTS);

export const RecipeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('customFieldValuesWide'), dialect, fieldNames: z.array(FieldName).min(1).max(MAX_FIELDS), projectKeys }),
  z.strictObject({
    kind: z.literal('issueIdMap'),
    dialect,
    projectKeys,
    /** Project keys that changed in the migration. */
    keyRenames: z.array(z.strictObject({ from: ProjectKey, to: ProjectKey })).max(MAX_PROJECTS),
  }),
  z.strictObject({ kind: z.literal('userMap'), dialect, includeInactive: z.boolean() }),
  z.strictObject({ kind: z.literal('appFieldDiscovery'), dialect, pluginKey: PluginKey }),
  /** Without a property key, only the query that lists the keys. */
  z.strictObject({ kind: z.literal('entityProperties'), dialect, propertyKey: PropertyKey.nullable() }),
  z.strictObject({ kind: z.literal('aoTableDiscovery'), dialect }),
]);
export type RecipeInput = z.infer<typeof RecipeSchema>;

/** The form on the Recipes tab and the agent's inputs: plain text for every setting. */
export interface RecipeText {
  kind: RecipeKind;
  dialect: Dialect;
  fieldNames: string;
  projectKeys: string;
  keyRenames: string;
  includeInactive: boolean;
  pluginKey: string;
  propertyKey: string;
}

/** Settings each recipe uses, in form order. */
export const RECIPE_FIELDS: Readonly<Record<RecipeKind, readonly Exclude<keyof RecipeText, 'kind' | 'dialect'>[]>> = {
  customFieldValuesWide: ['fieldNames', 'projectKeys'],
  issueIdMap: ['projectKeys', 'keyRenames'],
  userMap: ['includeInactive'],
  appFieldDiscovery: ['pluginKey'],
  entityProperties: ['propertyKey'],
  aoTableDiscovery: [],
};

const PROBLEMS: Readonly<Record<string, string>> = {
  fieldNames: `Enter 1 to ${MAX_FIELDS} field names, one per line. Names can use letters, digits, spaces and _ . : ( ) / - only. For any other name, generate the SQL with a similar name and correct it by hand.`,
  projectKeys: 'Enter at least one project key, for example ACME.',
  keyRenames: 'Enter changed project keys as OLD=NEW, for example ACME=ACM.',
  pluginKey: 'Enter the plugin key of the retired app, for example com.example.riskregister.',
  propertyKey: 'Property keys use letters, digits, dots, dashes and underscores.',
};

export type ParsedRecipe = { ok: true; recipe: RecipeInput } | { ok: false; problems: string[] };

const items = (text: string) => [...new Set(text.split(/[,;\n]/).map((item) => item.trim()).filter((item) => item !== ''))];

/** Reads the text settings a recipe uses and ignores the others. Problems never repeat what was typed. */
export function parseRecipe(text: RecipeText): ParsedRecipe {
  const values: Record<keyof Omit<RecipeText, 'kind' | 'dialect'>, unknown> = {
    fieldNames: items(text.fieldNames),
    projectKeys: items(text.projectKeys),
    keyRenames: items(text.keyRenames).map((pair) => {
      const [from = '', to = '', ...rest] = pair.split('=').map((key) => key.trim());
      return { from, to: rest.length > 0 ? '' : to };
    }),
    includeInactive: text.includeInactive,
    pluginKey: text.pluginKey,
    propertyKey: text.propertyKey.trim() === '' ? null : text.propertyKey,
  };
  const used = Object.fromEntries(RECIPE_FIELDS[text.kind].map((key) => [key, values[key]]));
  const parsed = RecipeSchema.safeParse({ kind: text.kind, dialect: text.dialect, ...used });
  if (parsed.success) return { ok: true, recipe: parsed.data };
  const keys = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
  return { ok: false, problems: keys.map((key) => PROBLEMS[key] ?? 'Choose a database and a recipe.') };
}
