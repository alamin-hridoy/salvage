import type { Dialect, RecipeKind } from './params';

export const DIALECT_NAMES: Readonly<Record<Dialect, string>> = { postgresql: 'PostgreSQL', mysql: 'MySQL' };

/** Name, purpose and next step of each recipe, for the Recipes tab and the agent. */
export const RECIPES: Readonly<Record<RecipeKind, { name: string; purpose: string; next: string }>> = {
  customFieldValuesWide: {
    name: 'Custom field values',
    purpose: 'One row per issue, one column per field. Options come out as their names, and several values are joined with “;”.',
    next: 'Save the result as a CSV file and upload it as a new import. You also need the issue ID map, and the user map if a field holds people.',
  },
  issueIdMap: {
    name: 'Issue ID map',
    purpose: 'Links Data Center issue IDs to issue keys, so Salvage can find each issue in Cloud.',
    next: 'Save the result as a CSV file and upload it as the issue ID map of your import. If a project got a new key in the migration, enter it under changed project keys.',
  },
  userMap: {
    name: 'User map',
    purpose: 'Links user keys and usernames to email addresses, so Salvage can find each person in Cloud.',
    next: 'Save the result as a CSV file and upload it as the user map of your import. The file contains email addresses, so delete your copy afterwards. People without an email address are left out.',
  },
  appFieldDiscovery: {
    name: 'Find the app’s custom fields',
    purpose: 'Lists the custom fields a retired app added, with how many values each one has.',
    next: 'Use the field names in the custom field values recipe. If the fields have no values, the app kept its data elsewhere: try the issue properties and app tables recipes.',
  },
  entityProperties: {
    name: 'Issue properties',
    purpose: 'Lists the property keys in use. With a property key, also exports that property for every issue.',
    next: 'Run the first query to find the key. Export the result of the second one as a CSV file, upload it as a new import, and map json_value to an issue property with the JSON transform.',
  },
  aoTableDiscovery: {
    name: 'Find app tables',
    purpose: 'Lists the tables apps created for themselves (AO_…), with rough row counts.',
    next: 'Look for tables named after the app’s data and write a query for them yourself. In PostgreSQL, put these names in double quotes.',
  },
};

/** How to get a clean CSV file (docs/08-DC-EXPORT-RECIPES.md). */
export function exportTips(dialect: Dialect): string[] {
  return [
    dialect === 'postgresql'
      ? 'With psql: \\copy (the query without its last semicolon, on one line) TO \'export.csv\' WITH CSV HEADER ENCODING \'UTF8\''
      : 'Use a client such as DBeaver or MySQL Workbench. Run all statements in the same session, then export the result as CSV, in UTF-8, with a header row.',
    'Check that empty cells are really empty and don’t contain the word NULL.',
    'Dates are shown in the time zone of your database session. If days are off by one, set the session to the time zone of the Jira server.',
    'Two fields with the same name end up in one column. Rename one of them first.',
    'Look at the file in a text editor, not in Excel, which can change IDs and dates.',
  ];
}
