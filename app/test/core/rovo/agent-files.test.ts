/** The prompt, the manifest and the code have to agree: Rovo only sees the first two. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIELD_TRANSFORMS } from '../../../src/core/mapping/compat';
import { parseMapping } from '../../../src/core/mapping/validate';
import { DIALECTS, RECIPE_KINDS } from '../../../src/core/recipes/params';
import { DraftInput, FieldsInput, ImportInput, NoInput, OptionsInput, RecipeActionInput, ReportInput } from '../../../src/core/rovo/inputs';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const prompt = read('resources/agent/prompt.md');
const manifest = read('manifest.yml');
const actionsCode = read('src/rovo/actions.ts');

const section = (from: string, to: string) => manifest.slice(manifest.indexOf(`\n${from}\n`), manifest.indexOf(`\n${to}\n`));
const agent = section('  rovo:agent:', '  # None of these can approve a mapping, apply changes or roll them back (ADR-003).');
const actions = section('  action:', '  consumer:')
  .split(/\n {4}- key: /)
  .slice(1)
  .map((text) => ({
    key: text.split('\n')[0] ?? '',
    fn: /function: (\S+)/.exec(text)?.[1] ?? '',
    verb: /actionVerb: (\S+)/.exec(text)?.[1] ?? '',
    inputs: Object.fromEntries([...text.matchAll(/\n {8}(\w+):\n {10}title: .+\n {10}type: (\w+)\n {10}required: (true|false)/g)].map(([, name = '', type, required]) => [name, { type, required: required === 'true' }])),
  }));

describe('manifest', () => {
  it('lists the same actions for the agent, the action modules and the code', () => {
    const keys = actions.map((a) => a.key);
    expect(keys).toEqual(['list-imports', 'get-import-profile', 'list-jira-fields', 'get-field-options', 'save-draft-mapping', 'run-dry-run', 'get-dry-run-report', 'generate-export-sql']);
    expect([...agent.slice(agent.indexOf('      actions:')).matchAll(/- (\S+)/g)].map((m) => m[1])).toEqual(keys);
    for (const { key, fn } of actions) {
      const handler = new RegExp(`- key: ${fn}\\n {6}handler: rovo/actions\\.(\\w+)`).exec(manifest)?.[1];
      expect(actionsCode, key).toContain(`export const ${handler} = guardedAction('${key}',`);
      expect(actionsCode, key).toContain(`'${key}': ${handler},`);
    }
  });

  it('gives only the two actions that change Salvage data a verb other than GET', () => {
    expect(actions.filter((a) => a.verb !== 'GET').map((a) => [a.key, a.verb])).toEqual([['save-draft-mapping', 'UPDATE'], ['run-dry-run', 'TRIGGER']]);
  });

  it('declares the inputs the code checks', () => {
    const schemas = { 'list-imports': NoInput, 'get-import-profile': ImportInput, 'list-jira-fields': FieldsInput, 'get-field-options': OptionsInput, 'save-draft-mapping': DraftInput, 'run-dry-run': ImportInput, 'get-dry-run-report': ReportInput, 'generate-export-sql': RecipeActionInput };
    for (const [key, schema] of Object.entries(schemas)) {
      const inputs = actions.find((a) => a.key === key)?.inputs ?? {};
      expect(Object.keys(inputs), key).toEqual(Object.keys(schema.shape));
      for (const [name, input] of Object.entries(inputs)) {
        expect(input.type, name).toBe(name === 'includeInactiveUsers' ? 'boolean' : 'string');
        const field = (schema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean } }>)[name];
        expect(field?.safeParse(undefined).success, `${key} ${name}`).toBe(!input.required);
      }
    }
  });
});

it('offers the recipes and databases the code has', () => {
  const description = actions.find((a) => a.key === 'generate-export-sql');
  expect(description).toBeDefined();
  for (const name of [...RECIPE_KINDS, ...DIALECTS]) expect(manifest).toContain(name);
});

describe('prompt', () => {
  it('contains every rule from 05-SECURITY word for word', () => {
    const doc = readFileSync(new URL('../../../../docs/05-SECURITY.md', import.meta.url), 'utf8');
    const rules = doc.slice(doc.indexOf('## Rovo agent prompt rules'), doc.indexOf('## Privacy and compliance')).split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
    expect(rules).toHaveLength(7);
    for (const rule of rules) expect(prompt).toContain(rule);
  });

  it('names only actions that exist', () => {
    const named = [...prompt.matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)].map((m) => m[1]);
    expect(new Set(named)).toEqual(new Set(actions.map((a) => a.key)));
  });

  it('shows a mapping Salvage accepts and the right transforms for each field type', () => {
    const example = prompt.split('\n').find((l) => l.startsWith('{"version"')) ?? '';
    expect(parseMapping(JSON.parse(example))).toMatchObject({ ok: true });
    for (const [kind, transforms] of Object.entries(FIELD_TRANSFORMS)) expect(prompt).toContain(`\n  - ${kind}: ${transforms.join(', ')}\n`);
  });

  it('shows transform settings Salvage accepts', () => {
    const settings = [...prompt.matchAll(/\{"type":"[^}]*\}\}?/g)].map((m) => m[0]).filter((t) => !t.includes('"column"'));
    expect(settings.length).toBeGreaterThanOrEqual(12);
    for (const text of settings) {
      const balanced = text.split('{').length === text.split('}').length ? text : text.slice(0, -1);
      const transform = JSON.parse(balanced) as unknown;
      const mapping = { version: 1, locator: { mode: 'issueKey', column: 'k' }, emptyCell: 'skip', targets: [{ column: 'c', target: { kind: 'field', fieldId: 'f' }, transform }] };
      expect(parseMapping(mapping), balanced).toMatchObject({ ok: true });
    }
  });
});
