import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aliases, buildRecipe } from '../../../src/core/recipes/build';
import { exportTips, RECIPES } from '../../../src/core/recipes/describe';
import { DIALECTS, MAX_FIELDS, parseRecipe, RECIPE_KINDS, type RecipeText } from '../../../src/core/recipes/params';

const EXAMPLE: RecipeText = {
  kind: 'customFieldValuesWide',
  dialect: 'postgresql',
  fieldNames: 'Risk level\nReview date',
  projectKeys: 'ACME, OPS',
  keyRenames: '',
  includeInactive: false,
  pluginKey: 'com.example.riskregister',
  propertyKey: 'com.example.riskregister.meta',
};
const sql = (patch: Partial<RecipeText> = {}) => {
  const parsed = parseRecipe({ ...EXAMPLE, ...patch });
  if (!parsed.ok) throw new Error(parsed.problems.join(' '));
  return buildRecipe(parsed.recipe, '2026-12-20');
};
const problems = (patch: Partial<RecipeText>) => {
  const parsed = parseRecipe({ ...EXAMPLE, ...patch });
  return parsed.ok ? [] : parsed.problems;
};
/** Comments and layout don't matter for the comparison with the doc. */
const plain = (text: string) => text.replace(/^\s*--.*$/gm, '').replace(/\s+/g, ' ').trim();

describe('buildRecipe', () => {
  const doc = readFileSync(new URL('../../../../docs/08-DC-EXPORT-RECIPES.md', import.meta.url), 'utf8');
  const blocks = [...doc.matchAll(/```sql\n([^`]+)```/g)].map((m) => plain(m[1] ?? ''));
  const cells = [...doc.matchAll(/^\| \w+ \| `(SELECT .+;)` \|$/gm)].map((m) => plain(m[1] ?? ''));

  it.each<[string, Partial<RecipeText>]>([
    ['custom fields, PostgreSQL', {}],
    ['custom fields, MySQL', { dialect: 'mysql' }],
    ['issue ID map', { kind: 'issueIdMap' }],
    ['user map', { kind: 'userMap' }],
    ['user map, MySQL', { kind: 'userMap', dialect: 'mysql' }],
    ['app fields', { kind: 'appFieldDiscovery' }],
    ['entity properties', { kind: 'entityProperties' }],
  ])('writes the SQL of the recipe doc: %s', (_, patch) => {
    expect(blocks).toContain(plain(sql(patch)));
  });
  it.each(DIALECTS)('writes the app table query of the recipe doc: %s', (dialect) => {
    expect(cells).toContain(plain(sql({ kind: 'aoTableDiscovery', dialect })));
  });

  const every = DIALECTS.flatMap((dialect) => RECIPE_KINDS.map((kind) => [dialect, kind] as const));
  it.each(every)('keeps its form: %s %s', (dialect, kind) => {
    expect(sql({ dialect, kind, keyRenames: 'ACME=ACM' })).toMatchSnapshot();
  });
  it.each(every)('starts with the banner and only reads: %s %s', (dialect, kind) => {
    const [banner, ...statements] = sql({ dialect, kind }).trim().split('\n\n');
    expect(banner).toBe(`-- Salvage recipe ${kind} (${dialect}) — READ-ONLY. Run on a replica or with a read-only user. Generated 2026-12-20.`);
    expect(statements.length).toBeGreaterThan(0);
    for (const statement of statements) {
      expect(statement).toMatch(/^(SELECT |SET SESSION group_concat_max_len = 1000000;$)/);
      expect(statement.match(/;/g)?.length).toBe(1 + (statement.match(/';'/g)?.length ?? 0));
      expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|INTO)\b/i);
    }
  });

  it('renames projects, leaves the property query out, and includes inactive users on request', () => {
    expect(sql({ kind: 'issueIdMap', keyRenames: 'ACME = ACM\nOPS=OP' })).toContain("CASE p.pkey WHEN 'ACME' THEN 'ACM' WHEN 'OPS' THEN 'OP' ELSE p.pkey END || '-' || ji.issuenum AS issue_key");
    expect(sql({ kind: 'entityProperties', propertyKey: ' ' })).not.toContain('json_value');
    expect(sql({ kind: 'userMap', includeInactive: true })).not.toContain('active');
  });
  it('matches an underscore in a plugin key as an underscore', () => {
    expect(sql({ kind: 'appFieldDiscovery', pluginKey: 'com.my_app' })).toContain("LIKE 'com.my\\_app:%'");
  });
});

describe('aliases', () => {
  it('makes unique names that need no quotes', () => {
    expect(aliases(['Risk level', 'risk-level', 'Cost (USD)', '3rd party', '---', 'Order', 'Row number', 'DC issue ID'], ['dc_issue_id'])).toEqual([
      'risk_level', 'risk_level_2', 'cost_usd', 'field_3rd_party', 'field', 'order_value', 'row_number_value', 'dc_issue_id_2',
    ]);
    const long = aliases(['a'.repeat(200), 'a'.repeat(201)]);
    expect(new Set(long).size).toBe(2);
    for (const alias of long) expect(alias.length).toBeLessThanOrEqual(60);
  });
});

describe('parseRecipe', () => {
  it.each([
    "Risk' OR 1=1", 'Risk -- "', 'Risk”', 'Risk’', 'a\\', 'x/*', '*/x', 'Risk`', 'é', 'x'.repeat(256), 'a\u0000b',
  ])('refuses the field name %j', (fieldNames) => {
    expect(problems({ fieldNames })).toEqual([expect.stringContaining('field names') as unknown]);
  });
  it('splits on semicolons and commas, so they never reach the SQL', () => {
    expect(problems({ fieldNames: "Risk'; DROP TABLE jiraissue" })).toHaveLength(1);
    expect(sql({ fieldNames: 'Risk; DROP TABLE jiraissue' })).toContain("cf.cfname IN ('Risk', 'DROP TABLE jiraissue')");
  });
  it('lets a comment marker through only inside a text literal', () => {
    expect(sql({ fieldNames: 'Risk -- level' })).toContain("cf.cfname IN ('Risk -- level')");
  });
  it.each<[Partial<RecipeText>, number]>([
    [{ fieldNames: '', projectKeys: '' }, 2],
    [{ projectKeys: 'acme' }, 1],
    [{ projectKeys: "ACME') OR ('1'='1" }, 1],
    [{ fieldNames: Array.from({ length: MAX_FIELDS + 1 }, (_, i) => `F${i}`).join('\n') }, 1],
    [{ kind: 'issueIdMap', keyRenames: 'ACME' }, 1],
    [{ kind: 'issueIdMap', keyRenames: 'A=B=C' }, 1],
    [{ kind: 'appFieldDiscovery', pluginKey: '' }, 1],
    [{ kind: 'appFieldDiscovery', pluginKey: "x%' OR '1" }, 1],
    [{ kind: 'entityProperties', propertyKey: "a'b" }, 1],
    [{ dialect: 'oracle' as 'mysql' }, 1],
  ])('explains %o', (patch, count) => {
    const found = problems(patch);
    expect(found).toHaveLength(count);
    expect(found.join()).not.toContain("'1");
  });
  it('ignores settings of other recipes', () => {
    expect(problems({ kind: 'aoTableDiscovery', fieldNames: "'", pluginKey: "'" })).toEqual([]);
  });
});

it('describes every recipe and how to export it', () => {
  for (const kind of RECIPE_KINDS) expect(RECIPES[kind].next).not.toBe('');
  expect(exportTips('postgresql')[0]).toContain('\\copy');
  expect(exportTips('mysql')[0]).toContain('same session');
});
