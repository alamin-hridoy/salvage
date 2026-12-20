import { z } from 'zod';
import { DIALECTS, RECIPE_KINDS } from '../recipes/params';

/**
 * Action inputs. The language model fills them in, so they're checked like any other outside input and
 * never used for identity. Unknown keys are dropped, not refused: Forge adds a `context` object to the
 * payload (FORGE-NOTES V37).
 */
const Id = z.string().trim().pipe(z.uuid());

/** A model often sends null or "" for an input it leaves out. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === null || (typeof value === 'string' && value.trim() === '') ? undefined : value), schema.optional());

/** Well above the largest mapping a person would write; keeps a runaway reply out of the parser. */
export const MAX_MAPPING_CHARS = 100_000;

export const NoInput = z.object({});
export const ImportInput = z.object({ jobId: Id });
export const FieldsInput = z.object({ search: optional(z.string().trim().max(100)) });
export const OptionsInput = z.object({ fieldId: z.string().trim().regex(/^[a-zA-Z0-9_]{1,64}$/) });
export const DraftInput = z.object({ jobId: Id, mappingJson: z.string().min(1).max(MAX_MAPPING_CHARS) });
export const ReportInput = z.object({ jobId: optional(Id), runId: optional(Id) });

const shortText = optional(z.string().max(20_000));
/** Settings that don't belong to the chosen recipe are ignored, so the model may send too many. */
export const RecipeActionInput = z.object({
  recipe: z.string().trim().pipe(z.enum(RECIPE_KINDS)),
  database: z.preprocess((value) => (typeof value === 'string' ? value.trim().toLowerCase().replace(/^postgres$/, 'postgresql') : value), z.enum(DIALECTS)),
  fieldNames: shortText,
  projectKeys: shortText,
  keyRenames: shortText,
  pluginKey: shortText,
  propertyKey: shortText,
  includeInactiveUsers: optional(z.union([z.boolean(), z.stringbool()])),
});

const HELP: Readonly<Record<string, string>> = {
  jobId: 'jobId isn’t valid. Call list-imports and use the jobId of the import.',
  runId: 'runId isn’t valid. Leave it out to get the latest dry run.',
  fieldId: 'fieldId isn’t valid. Call list-jira-fields and use the id of the field.',
  mappingJson: 'mappingJson isn’t valid. Send the whole mapping as one JSON text.',
  recipe: `recipe isn’t valid. Use one of: ${RECIPE_KINDS.join(', ')}.`,
  database: 'database isn’t valid. Salvage writes SQL for postgresql and mysql only.',
  search: 'search isn’t valid. Use part of a field name, up to 100 characters.',
};

/** What to correct, without repeating the value. */
export function inputHelp(error: z.ZodError): string {
  const key = error.issues[0]?.path[0];
  return (typeof key === 'string' && Object.hasOwn(HELP, key) ? HELP[key] : undefined) ?? 'The inputs aren’t valid.';
}
