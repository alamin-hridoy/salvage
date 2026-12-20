import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const root = new URL('../src/', import.meta.url);
const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => ({ name, text: readFileSync(new URL(name, root), 'utf8') }));
const filesWith = (pattern: RegExp) => sources.filter((f) => pattern.test(f.text)).map((f) => f.name);

/** ADR-003: one file writes to Jira, one runner uses it, and no Rovo action can start it. */
it('only the apply and rollback runner can change issues', () => {
  expect(filesWith(/from '.*\/jira\/writes'/)).toEqual(['runner/write-run.ts']);
  expect(filesWith(/\.write\('(PUT|DELETE)'/)).toEqual(['adapters/jira/writes.ts']);
  expect(filesWith(/requestJira\(/).sort()).toEqual(['adapters/jira/client.ts', 'adapters/jira/permissions.ts', 'adapters/jira/users.ts']);
  expect(filesWith(/from '.*\/write-run'/)).toEqual(['runner/run.ts']);
  for (const file of sources.filter((f) => f.name.startsWith('rovo/'))) expect(file.text).not.toMatch(/'APPLY'|'ROLLBACK'|insertRun|pushRun|resolvers\//);
});
