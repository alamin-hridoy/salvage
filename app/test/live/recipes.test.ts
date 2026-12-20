/**
 * Runs every recipe on real PostgreSQL and MySQL servers with a small invented Jira database, then feeds
 * the results to the import code. Needs Docker: `npm run check:recipes`. Not part of `npm run check`.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { profileColumns } from '../../src/core/csv/profile';
import type { SiteField } from '../../src/core/fields/field';
import { validateLookup } from '../../src/core/lookups/lookup';
import { suggestMapping } from '../../src/core/mapping/suggest';
import { validateMapping } from '../../src/core/mapping/validate';
import { aliases, buildRecipe } from '../../src/core/recipes/build';
import { DIALECTS, parseRecipe, type Dialect, type RecipeText } from '../../src/core/recipes/params';
import { RESERVED_WORDS } from '../../src/core/recipes/reserved';
import { parseDateText } from '../../src/core/transform/date-format';
import { parseCsv } from '../helpers/csv';

const live = process.env.RECIPES_DB !== undefined;
const name = (dialect: Dialect) => `salvage-recipes-${dialect}-${process.pid}`;
const docker = (args: string[], input?: string) => execFileSync('docker', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });

const CLIENT: Record<Dialect, { image: string[]; admin: string[]; reader: string[] }> = {
  postgresql: {
    image: ['-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:16-alpine'],
    admin: ['psql', '-h', '127.0.0.1', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '--csv'],
    // The session refuses anything that isn't read-only.
    reader: ['env', 'PGOPTIONS=-c default_transaction_read_only=on', 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '--csv'],
  },
  mysql: {
    image: ['-e', 'MYSQL_ALLOW_EMPTY_PASSWORD=1', '-e', 'MYSQL_DATABASE=jira', 'mysql:8.4'],
    admin: ['mysql', '-h127.0.0.1', '-uroot', '--default-character-set=utf8mb4', '--batch', 'jira'],
    // This user only has SELECT.
    reader: ['mysql', '-h127.0.0.1', '-ureader', '--default-character-set=utf8mb4', '--batch', 'jira'],
  },
};
const admin = (dialect: Dialect, text: string) => docker(['exec', '-i', name(dialect), ...CLIENT[dialect].admin], text);

/** `mysql --batch` prints tabs between cells and escapes special characters. */
const unescape = (cell: string) => (cell === 'NULL' ? '' : cell.replace(/\\(.)/g, (_, ch: string) => ({ n: '\n', t: '\t', '0': '\0' })[ch] ?? ch));
const table = (dialect: Dialect, output: string) =>
  dialect === 'postgresql' ? parseCsv(output) : output.trimEnd().split('\n').map((line) => line.split('\t').map(unescape));

const BASE: RecipeText = { kind: 'aoTableDiscovery', dialect: 'mysql', fieldNames: '', projectKeys: 'ACME, OPS', keyRenames: '', includeInactive: false, pluginKey: '', propertyKey: '' };
function run(dialect: Dialect, patch: Partial<RecipeText>): { header: string[]; rows: string[][] } {
  const parsed = parseRecipe({ ...BASE, ...patch, dialect });
  if (!parsed.ok) throw new Error(parsed.problems.join(' '));
  const output = docker(['exec', '-i', name(dialect), ...CLIENT[dialect].reader], buildRecipe(parsed.recipe, '2026-12-20'));
  const [header = [], ...rows] = table(dialect, output);
  return { header, rows };
}

const TYPES: Record<Dialect, { id: string; number: string; text: string; date: string }> = {
  postgresql: { id: 'numeric(18,0)', number: 'double precision', text: 'text', date: 'timestamp with time zone' },
  mysql: { id: 'decimal(18,0)', number: 'decimal(18,6)', text: 'longtext', date: 'datetime' },
};
/** Only the columns the recipes read, with the names and types in FORGE-NOTES V40–V42. */
function schema(dialect: Dialect): string {
  const { id, number, text, date } = TYPES[dialect];
  const ao = dialect === 'postgresql' ? (t: string) => `"${t}"` : (t: string) => `\`${t}\``;
  return `
CREATE TABLE project (id ${id}, pkey varchar(255));
CREATE TABLE jiraissue (id ${id}, pkey varchar(255), issuenum ${id}, project ${id});
CREATE TABLE customfield (id ${id}, cfname varchar(255), customfieldtypekey varchar(255));
CREATE TABLE customfieldvalue (id ${id}, issue ${id}, customfield ${id}, stringvalue varchar(255), numbervalue ${number}, textvalue ${text}, datevalue ${date});
CREATE TABLE customfieldoption (id ${id}, customfield ${id}, customvalue varchar(255));
CREATE TABLE app_user (id ${id}, user_key varchar(255), lower_user_name varchar(255));
CREATE TABLE cwd_user (id ${id}, directory_id ${id}, lower_user_name varchar(255), active numeric(9,0), email_address varchar(255));
CREATE TABLE entity_property (id ${id}, entity_name varchar(255), entity_id ${id}, property_key varchar(255), json_value ${text});
CREATE TABLE ${ao('AO_1A2B3C_RISK')} (id ${id});
CREATE TABLE ${ao('AOX_OTHER')} (id ${id});
INSERT INTO project VALUES (1, 'ACME'), (2, 'OPS'), (3, 'SECRET');
INSERT INTO jiraissue VALUES (10001, NULL, 1, 1), (10002, NULL, 2, 1), (10003, NULL, 1, 2), (10004, NULL, 1, 3);
INSERT INTO customfield VALUES
  (1, 'Risk level', 'com.my_app:risk'), (2, 'Review date', 'com.my_app:date'), (3, 'Risk score', 'com.myXapp:score'), (4, 'Tags', 'jira:multiselect'),
  (5, 'Notes', 'jira:textarea'), (6, 'Risk owner', 'jira:userpicker'), (7, 'Order', 'jira:textfield'), (8, 'Not exported', 'jira:textfield');
INSERT INTO customfieldoption VALUES (501, 1, 'High'), (502, 1, 'Low'), (503, 4, 'alpha'), (504, 4, 'beta');
INSERT INTO customfieldvalue VALUES
  (1, 10001, 1, '501', NULL, NULL, NULL), (2, 10001, 2, NULL, NULL, NULL, '2025-03-10 00:00:00'), (3, 10001, 3, NULL, 7, NULL, NULL),
  (4, 10001, 4, '503', NULL, NULL, NULL), (5, 10001, 4, '504', NULL, NULL, NULL), (6, 10001, 5, NULL, NULL, 'Says "hi",
it''s fine; ünïcode', NULL),
  (7, 10001, 6, 'jdoe', NULL, NULL, NULL), (8, 10001, 7, 'first', NULL, NULL, NULL), (9, 10001, 8, 'hidden', NULL, NULL, NULL),
  (10, 10002, 1, '502', NULL, NULL, NULL), (11, 10002, 2, NULL, NULL, NULL, '2025-12-31 00:00:00'), (12, 10002, 3, NULL, 2.5, NULL, NULL),
  (13, 10003, 1, '501', NULL, NULL, NULL), (14, 10004, 1, '501', NULL, NULL, NULL);
INSERT INTO app_user VALUES (1, 'jdoe', 'jane'), (2, 'JIRAUSER10100', 'jdoe'), (3, 'asmith', 'asmith'), (4, 'robot', 'robot'), (5, 'gone', 'gone');
INSERT INTO cwd_user VALUES
  (1, 1, 'jane', 1, 'jane@example.com'), (2, 1, 'jdoe', 1, 'john@example.com'), (3, 1, 'asmith', 1, 'b@example.com'), (4, 2, 'asmith', 1, 'a@example.com'),
  (5, 1, 'robot', 1, NULL), (6, 2, 'robot', 1, ''), (7, 1, 'gone', 0, 'gone@example.com');
INSERT INTO entity_property VALUES
  (1, 'IssueProperty', 10001, 'risk.meta', '{"a":"x, \\"y\\""}'), (2, 'IssueProperty', 10002, 'risk.meta', '[1]'), (3, 'IssueProperty', 10001, 'other', '1'), (4, 'ProjectProperty', 1, 'risk.meta', '2');
${dialect === 'mysql' ? "CREATE USER 'reader'@'%'; GRANT SELECT ON jira.* TO 'reader'@'%';" : 'ANALYZE;'}
`.replaceAll('\\"', dialect === 'mysql' ? '\\\\"' : '\\"');
}

const FIELDS = ['Risk level', 'Review date', 'Risk score', 'Tags', 'Notes', 'Risk owner', 'Order'];

describe.skipIf(!live).each(DIALECTS)('recipes on a real %s server', (dialect) => {
  beforeAll(async () => {
    docker(['run', '--rm', '-d', '--name', name(dialect), '--network', 'none', '--memory', '1g', ...CLIENT[dialect].image]);
    // Over TCP, because the images first start a temporary server that only listens on a socket.
    for (let attempt = 0; ; attempt += 1) {
      try {
        admin(dialect, 'SELECT 1;');
        break;
      } catch (error) {
        if (attempt >= 90) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    }
    admin(dialect, schema(dialect));
  }, 120_000);
  afterAll(() => {
    docker(['stop', '-t', '2', name(dialect)]);
  }, 30_000);

  it('can only read in the session the recipes use', () => {
    expect(() => docker(['exec', '-i', name(dialect), ...CLIENT[dialect].reader], 'DELETE FROM project;')).toThrow(/read-only|denied/);
  });

  it('exports custom fields Salvage can import', () => {
    const { header, rows } = run(dialect, { kind: 'customFieldValuesWide', fieldNames: FIELDS.join('\n') });
    expect(header).toEqual(['dc_issue_id', 'dc_issue_key', 'risk_level', 'review_date', 'risk_score', 'tags', 'notes', 'risk_owner', 'order_value']);
    expect(rows.map((r) => r.map((cell, i) => (i === 4 && cell !== '' ? String(Number(cell)) : i === 5 ? cell.split(';').sort().join(';') : cell)))).toEqual([
      ['10001', 'ACME-1', 'High', '2025-03-10 00:00:00', '7', 'alpha;beta', 'Says "hi",\nit\'s fine; ünïcode', 'jdoe', 'first'],
      ['10002', 'ACME-2', 'Low', '2025-12-31 00:00:00', '2.5', '', '', '', ''],
      ['10003', 'OPS-1', 'High', '', '', '', '', '', ''],
    ]);

    const profile = profileColumns(header, rows);
    const field = (id: string, label: string, kind: SiteField['kind']): SiteField => ({ id, name: label, custom: true, kind, typeName: String(kind) });
    const fields = [field('f1', 'Risk level', 'option'), field('f2', 'Review date', 'date'), field('f3', 'Risk score', 'number')];
    const { locator, targets } = suggestMapping(profile, fields);
    expect(locator).toEqual({ mode: 'dcIssueId', column: 'dc_issue_id', lookup: 'issueIdMap' });
    expect(targets.map((t) => [t.column, t.target, t.transform])).toEqual([
      ['risk_level', { kind: 'field', fieldId: 'f1' }, { type: 'option', caseInsensitive: true }],
      ['review_date', { kind: 'field', fieldId: 'f2' }, { type: 'date', format: 'yyyy-MM-dd HH:mm:ss' }],
      ['risk_score', { kind: 'field', fieldId: 'f3' }, { type: 'number' }],
    ]);
    const context = { header, fields: new Map(fields.map((f) => [f.id, f.kind])), lookups: { issueIdMap: 3, userMap: 1 } };
    if (locator !== null) expect(validateMapping({ version: 1, locator, emptyCell: 'skip', targets }, context)).toEqual([]);
    expect(parseDateText(rows[0]?.[3] ?? '', 'yyyy-MM-dd HH:mm:ss')).toBe('2025-03-10');
  });

  it('exports an issue ID map Salvage accepts, with changed project keys', () => {
    const map = run(dialect, { kind: 'issueIdMap', keyRenames: 'ACME=ACM' });
    expect(validateLookup('issueIdMap', map.header, map.rows)).toMatchObject({
      ok: true,
      entries: [{ from: '10001', to: 'ACM-1' }, { from: '10002', to: 'ACM-2' }, { from: '10003', to: 'OPS-1' }],
    });
  });

  it('exports a user map Salvage accepts, and keeps a reused username with the right person', () => {
    const map = run(dialect, { kind: 'userMap' });
    const found = validateLookup('userMap', map.header, map.rows);
    expect(found.ok ? Object.fromEntries(found.entries.map((e) => [e.from, e.to])) : found).toEqual({
      asmith: 'a@example.com',
      jane: 'jane@example.com',
      jdoe: 'jane@example.com',
      jirauser10100: 'john@example.com',
    });
    expect(run(dialect, { kind: 'userMap', includeInactive: true }).rows).toContainEqual(['gone', 'gone@example.com']);
  });

  it('finds the fields of one app', () => {
    const { header, rows } = run(dialect, { kind: 'appFieldDiscovery', pluginKey: 'com.my_app' });
    expect(header).toEqual(['custom_field_id', 'field_name', 'type_key', 'value_rows']);
    expect(rows).toEqual([['1', 'Risk level', 'com.my_app:risk', '4'], ['2', 'Review date', 'com.my_app:date', '2']]);
  });

  it('lists and exports issue properties', () => {
    const { header, rows } = run(dialect, { kind: 'entityProperties', propertyKey: 'risk.meta' });
    expect(header.slice(0, 3)).toEqual(['entity_name', 'property_key', 'rows_count']);
    expect(rows[0]).toEqual(['IssueProperty', 'risk.meta', '2']);
    const second = rows.findIndex((r) => r[0] === 'dc_issue_id');
    expect(rows.slice(second)).toEqual([
      ['dc_issue_id', 'dc_issue_key', 'property_key', 'json_value'],
      ['10001', 'ACME-1', 'risk.meta', '{"a":"x, \\"y\\""}'],
      ['10002', 'ACME-2', 'risk.meta', '[1]'],
    ]);
    expect(run(dialect, { kind: 'entityProperties' }).rows).toHaveLength(3);
  });

  it('lists app tables only', () => {
    expect(run(dialect, { kind: 'aoTableDiscovery' }).rows.map((r) => r[0])).toEqual(['AO_1A2B3C_RISK']);
  });

  it('gives every reserved word an alias the server accepts', () => {
    const names = aliases([...RESERVED_WORDS]);
    expect(admin(dialect, `SELECT ${names.map((alias) => `1 AS ${alias}`).join(', ')};`)).toContain('order_value');
    if (dialect === 'mysql') {
      const words = admin(dialect, 'SELECT LOWER(WORD) FROM INFORMATION_SCHEMA.KEYWORDS WHERE RESERVED = 1;').trimEnd().split('\n').slice(1);
      expect([...RESERVED_WORDS].sort()).toEqual(words.sort());
    }
  });
});
