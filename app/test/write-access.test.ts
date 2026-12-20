import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = new URL('../src/', import.meta.url);
const sources = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts'))
  .map((name) => ({ name, text: readFileSync(new URL(name, root), 'utf8') }));
const filesWith = (pattern: RegExp) => sources.filter((f) => pattern.test(f.text)).map((f) => f.name);

/** Every file a module loads, directly or through others. Type-only imports don't load anything. */
function reachable(start: string): Set<string> {
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const text = sources.find((f) => f.name === name)?.text ?? '';
    for (const [, path = ''] of text.matchAll(/^(?:import|export) (?!type ).*?from '(\.[^']+)';/gms)) {
      const target = `${normalize(join(dirname(name), path))}.ts`;
      if (!existsSync(new URL(target, root))) throw new Error(`can't follow ${path} from ${name}`);
      visit(target);
    }
  };
  visit(start);
  return seen;
}

/** ADR-003: one file writes to Jira, one runner uses it, and no Rovo action can start it. */
describe('write access', () => {
  it('only the apply and rollback runner can change issues', () => {
    expect(filesWith(/from '.*\/jira\/writes'/)).toEqual(['runner/write-run.ts']);
    expect(filesWith(/\.write\('(PUT|DELETE)'/)).toEqual(['adapters/jira/writes.ts']);
    expect(filesWith(/requestJira\(/).sort()).toEqual(['adapters/jira/client.ts', 'adapters/jira/permissions.ts', 'adapters/jira/users.ts']);
    expect(filesWith(/from '.*\/write-run'/)).toEqual(['runner/run.ts']);
  });

  it('only the admin page can approve a mapping, or start an apply or a rollback', () => {
    expect(filesWith(/\bapprove\(/).sort()).toEqual(['adapters/store/mapping-repo.ts', 'resolvers/mapping.ts']);
    expect(filesWith(/from '.*\/launch'/).sort()).toEqual(['resolvers/runs.ts', 'services/dry-run.ts']);
    expect(filesWith(/\binsertRun\(/).sort()).toEqual(['adapters/store/run-repo.ts', 'services/launch.ts']);
    expect(sources.find((f) => f.name === 'services/dry-run.ts')?.text).not.toMatch(/'APPLY'|'ROLLBACK'/);
  });

  it('the Rovo actions load nothing that writes to Jira, and no resolver', () => {
    const loaded = [...reachable('rovo/actions.ts')];
    expect(loaded).toContain('services/dry-run.ts');
    expect(loaded.filter((name) => /^resolvers\/|^adapters\/jira\/writes|^runner\/(run|write-run|consumer|work)\.ts/.test(name))).toEqual([]);
    for (const file of sources.filter((f) => f.name.startsWith('rovo/'))) {
      expect(file.text).not.toMatch(/'APPLY'|'ROLLBACK'|approve\(|insertRun|pushRun|launch|adapters\/store/);
    }
  });
});
