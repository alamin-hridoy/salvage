import type { Dialect, RecipeInput } from './params';
import { RESERVED_WORDS } from './reserved';

/**
 * Read-only SQL an admin runs on their own Jira Data Center database (docs/08-DC-EXPORT-RECIPES.md).
 * Pure text: Salvage never connects to that database. Inputs come from `parseRecipe`, already checked.
 */

/** A text literal. The input checks don't allow quotes; doubling them is the second barrier (T7). */
const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;
const list = (values: readonly string[]) => values.map(literal).join(', ');
/** For LIKE: `_` would match any character. */
const likeLiteral = (value: string) => literal(`${value.replace(/_/g, '\\_')}:%`);

/** PostgreSQL cuts longer names. */
const MAX_ALIAS = 60;

/** Column names for the export: `Risk level` → `risk_level`. Unique, and usable without quotes. */
export function aliases(names: readonly string[], taken: readonly string[] = []): string[] {
  const used = new Set(taken);
  return names.map((name) => {
    const words = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const safe = words === '' || /^[0-9]/.test(words) ? `field_${words}`.replace(/_$/, '') : RESERVED_WORDS.has(words) ? `${words}_value` : words;
    const base = safe.slice(0, MAX_ALIAS);
    let alias = base;
    for (let n = 2; used.has(alias); n += 1) alias = `${base.slice(0, MAX_ALIAS - 4)}_${n}`;
    used.add(alias);
    return alias;
  });
}

interface Expressions {
  /** Joins an issue's project key (an SQL expression) and number. */
  key: (project: string) => string;
  number: string;
  date: string;
  /** Joins the values of several rows with `;`. */
  join: (value: string) => string;
  optionId: string;
  aoTables: string;
}

const SQL: Readonly<Record<Dialect, Expressions>> = {
  postgresql: {
    key: (project) => `${project} || '-' || ji.issuenum`,
    number: 'CAST(cfv.numbervalue AS text)',
    date: "to_char(cfv.datevalue, 'YYYY-MM-DD HH24:MI:SS')",
    join: (value) => `string_agg(${value}, ';')`,
    optionId: 'CAST(cfo.id AS text)',
    aoTables: `SELECT relname AS table_name, n_live_tup AS approx_rows
FROM pg_stat_user_tables
WHERE relname LIKE 'AO\\_%'
ORDER BY n_live_tup DESC;`,
  },
  mysql: {
    key: (project) => `CONCAT(${project}, '-', ji.issuenum)`,
    number: 'CAST(cfv.numbervalue AS CHAR)',
    date: "DATE_FORMAT(cfv.datevalue, '%Y-%m-%d %H:%i:%s')",
    join: (value) => `GROUP_CONCAT(${value} SEPARATOR ';')`,
    optionId: 'CAST(cfo.id AS CHAR)',
    aoTables: `SELECT table_name, table_rows AS approx_rows
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_name LIKE 'AO\\_%'
ORDER BY table_rows DESC;`,
  },
};

function customFieldValues(recipe: Extract<RecipeInput, { kind: 'customFieldValuesWide' }>): string[] {
  const { key, number, date, join, optionId } = SQL[recipe.dialect];
  const names = aliases(recipe.fieldNames, ['dc_issue_id', 'dc_issue_key']);
  const value = `COALESCE(cfo.customvalue, cfv.stringvalue, ${number}, cfv.textvalue, ${date})`;
  const columns = recipe.fieldNames.map((field, i) => `       ${join(`CASE WHEN cf.cfname = ${literal(field)} THEN ${value} END`)} AS ${names[i] ?? ''}`);
  return [
    // MySQL cuts joined values at 1,024 characters by default.
    ...(recipe.dialect === 'mysql' ? ['SET SESSION group_concat_max_len = 1000000;'] : []),
    `SELECT ji.id AS dc_issue_id,
       ${key('p.pkey')} AS dc_issue_key,
${columns.join(',\n')}
FROM customfieldvalue cfv
JOIN customfield cf ON cf.id = cfv.customfield
JOIN jiraissue ji ON ji.id = cfv.issue
JOIN project p ON p.id = ji.project
LEFT JOIN customfieldoption cfo ON cfo.customfield = cfv.customfield AND ${optionId} = cfv.stringvalue
WHERE cf.cfname IN (${list(recipe.fieldNames)})
  AND p.pkey IN (${list(recipe.projectKeys)})
GROUP BY ji.id, p.pkey, ji.issuenum
ORDER BY ji.id;`,
  ];
}

function issueIdMap(recipe: Extract<RecipeInput, { kind: 'issueIdMap' }>): string[] {
  const renames = recipe.keyRenames.map(({ from, to }) => ` WHEN ${literal(from)} THEN ${literal(to)}`).join('');
  const project = renames === '' ? 'p.pkey' : `CASE p.pkey${renames} ELSE p.pkey END`;
  return [
    `SELECT ji.id AS dc_issue_id, ${SQL[recipe.dialect].key(project)} AS issue_key
FROM jiraissue ji
JOIN project p ON p.id = ji.project
WHERE p.pkey IN (${list(recipe.projectKeys)})
ORDER BY ji.id;`,
  ];
}

/**
 * User fields hold the user key; older data can hold the username. Both are exported. Someone's old
 * username can now belong to another person: then it stays with the person whose key it is.
 */
function userMap(recipe: Extract<RecipeInput, { kind: 'userMap' }>): string[] {
  const where = `WHERE cu.email_address <> ''${recipe.includeInactive ? '' : '\n  AND cu.active = 1'}`;
  const from = `FROM app_user au
JOIN cwd_user cu ON cu.lower_user_name = au.lower_user_name`;
  return [
    `SELECT au.user_key AS dc_user, MIN(cu.email_address) AS email
${from}
${where}
GROUP BY au.user_key
UNION
SELECT au.lower_user_name AS dc_user, MIN(cu.email_address) AS email
${from}
${where}
  AND NOT EXISTS (
    SELECT 1 FROM app_user other
    WHERE LOWER(other.user_key) = au.lower_user_name AND other.lower_user_name <> au.lower_user_name
  )
GROUP BY au.lower_user_name
ORDER BY dc_user;`,
  ];
}

const appFields = (recipe: Extract<RecipeInput, { kind: 'appFieldDiscovery' }>): string[] => [
  `SELECT cf.id AS custom_field_id, cf.cfname AS field_name, cf.customfieldtypekey AS type_key,
       COUNT(cfv.id) AS value_rows
FROM customfield cf
LEFT JOIN customfieldvalue cfv ON cfv.customfield = cf.id
WHERE cf.customfieldtypekey LIKE ${likeLiteral(recipe.pluginKey)}
GROUP BY cf.id, cf.cfname, cf.customfieldtypekey
ORDER BY value_rows DESC;`,
];

const entityProperties = (recipe: Extract<RecipeInput, { kind: 'entityProperties' }>): string[] => [
  `SELECT entity_name, property_key, COUNT(*) AS rows_count
FROM entity_property
GROUP BY entity_name, property_key
ORDER BY rows_count DESC;`,
  ...(recipe.propertyKey === null
    ? []
    : [
        `SELECT ep.entity_id AS dc_issue_id,
       ${SQL[recipe.dialect].key('p.pkey')} AS dc_issue_key,
       ep.property_key,
       ep.json_value
FROM entity_property ep
JOIN jiraissue ji ON ji.id = ep.entity_id
JOIN project p ON p.id = ji.project
WHERE ep.entity_name = 'IssueProperty'
  AND ep.property_key = ${literal(recipe.propertyKey)}
ORDER BY ep.entity_id;`,
      ]),
];

function statements(recipe: RecipeInput): string[] {
  switch (recipe.kind) {
    case 'customFieldValuesWide':
      return customFieldValues(recipe);
    case 'issueIdMap':
      return issueIdMap(recipe);
    case 'userMap':
      return userMap(recipe);
    case 'appFieldDiscovery':
      return appFields(recipe);
    case 'entityProperties':
      return entityProperties(recipe);
    case 'aoTableDiscovery':
      return [SQL[recipe.dialect].aoTables];
  }
}

/** The whole script: a banner, then one or more read-only statements. `date` is `yyyy-MM-dd`. */
export function buildRecipe(recipe: RecipeInput, date: string): string {
  const banner = `-- Salvage recipe ${recipe.kind} (${recipe.dialect}) — READ-ONLY. Run on a replica or with a read-only user. Generated ${date}.`;
  return `${[banner, ...statements(recipe)].join('\n\n')}\n`;
}
