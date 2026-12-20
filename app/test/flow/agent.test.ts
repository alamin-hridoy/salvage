/** The Rovo agent end to end: its real actions on real SQL, with a person approving in between. */
import { describe, expect, it } from 'vitest';
import { ACCOUNT, approve, call, db, drain, hold, jira, logs, start, upload } from '../helpers/flow';
import type { Mapping } from '../../src/core/mapping/schema';
import { utf8Length } from '../../src/core/csv/limits';
import { MAX_REPLY_BYTES } from '../../src/core/rovo/fit';
import { actionHandlers } from '../../src/rovo/actions';
import { DEMO_MAPPING, FIELD } from '../helpers/demo-site';

/** Calls an action the way Forge does: the inputs plus a `context` object, and the user in the function context. */
async function say(key: string, inputs: Record<string, unknown> = {}): Promise<string> {
  const reply = await actionHandlers[key]?.({ ...inputs, context: { cloudId: 'c', moduleKey: key } }, { principal: { accountId: ACCOUNT } });
  expect(utf8Length(reply ?? '')).toBeLessThanOrEqual(MAX_REPLY_BYTES);
  return reply ?? '';
}
const act = async (key: string, inputs?: Record<string, unknown>) => JSON.parse(await say(key, inputs)) as Record<string, unknown>;

describe('the agent', () => {
  it('drafts a mapping, waits for the approval, starts a dry run and explains it', async () => {
    const jobId = await upload();
    expect(await act('list-imports')).toMatchObject({ total: 1, imports: [{ jobId, rows: 35, mapping: 'none', lastRun: null }] });

    const profile = await act('get-import-profile', { jobId });
    const suggested = profile.suggestedMapping as Mapping;
    expect(profile).toMatchObject({ rows: 35, shownColumns: 7, lookupMapEntries: { userMap: expect.any(Number) as unknown } });
    expect(suggested.targets).toHaveLength(5);
    expect(await act('list-jira-fields', { search: 'risk level' })).toMatchObject({ fields: [{ id: FIELD.riskLevel, type: 'option', supported: true }] });
    expect(await act('get-field-options', { fieldId: FIELD.riskLevel })).toMatchObject({ values: ['Low', 'Medium', 'High', 'Severe'] });

    // The suggestion is already a mapping Salvage accepts.
    expect(await act('save-draft-mapping', { jobId, mappingJson: JSON.stringify(suggested) })).toMatchObject({ saved: true, state: 'DRAFT' });
    expect(await act('save-draft-mapping', { jobId, mappingJson: JSON.stringify(DEMO_MAPPING) })).toMatchObject({ saved: true });
    expect(await call('getMapping', { jobId })).toMatchObject({ state: 'DRAFT', source: 'rovo', approved: null, mapping: DEMO_MAPPING });
    expect(await act('get-import-profile', { jobId })).toMatchObject({ mappingState: 'DRAFT', currentMapping: DEMO_MAPPING });

    expect(await say('run-dry-run', { jobId })).toContain('isn’t approved');
    expect(await say('get-dry-run-report', { jobId })).toContain('no dry run yet');
    expect(hold.events).toEqual([]);

    await approve(jobId);
    const { runId } = await act('run-dry-run', { jobId });
    expect(await say('run-dry-run', { jobId })).toContain('another run');
    expect(await act('get-dry-run-report', { runId })).toMatchObject({ status: 'QUEUED', rowsDone: 0, next: expect.stringContaining('isn’t finished') as unknown });
    await drain();

    const report = await act('get-dry-run-report');
    expect(report).toMatchObject({ runId, status: 'DONE', import: 'Risk', cellsByStatus: { OK: 183, NOOP: 13, SKIP: 26, ERROR: 21, CONFLICT: 2 } });
    expect((report.problems as { code: string; cells: number }[])[0]).toMatchObject({ code: 'NOT_IN_ID_MAP', cells: 8, fix: expect.stringContaining('issue ID map') as unknown });
    expect(await act('get-dry-run-report', { jobId })).toEqual(report);

    expect(jira().writes()).toEqual([]);
    expect(db.all("SELECT actor, action, details_json LIKE '%\"source\":\"rovo\"%' AS rovo FROM audit WHERE action IN ('RUN_STARTED', 'MAPPING_APPROVED')")).toEqual([
      { actor: ACCOUNT, action: 'MAPPING_APPROVED', rovo: 0 },
      { actor: ACCOUNT, action: 'RUN_STARTED', rovo: 1 },
    ]);
    const text = logs.join('\n');
    expect(text).not.toContain(ACCOUNT);
    expect(text).not.toMatch(/jdoe|asmith|Critical|@/);
  });

  it('puts an approved mapping back to DRAFT when it saves a new one', async () => {
    const jobId = await upload();
    await approve(jobId);
    expect((await act('save-draft-mapping', { jobId, mappingJson: JSON.stringify({ ...DEMO_MAPPING, emptyCell: 'clear' }) })).warning).toContain('delete');
    expect(await say('run-dry-run', { jobId })).toContain('isn’t approved');
  });

  it('returns problems instead of saving', async () => {
    const jobId = await upload();
    const broken = { ...DEMO_MAPPING, targets: [{ column: 'nope', target: { kind: 'field', fieldId: 'status' }, transform: { type: 'text' } }] };
    expect(await act('save-draft-mapping', { jobId, mappingJson: JSON.stringify(broken) })).toMatchObject({
      saved: false,
      problems: [{ where: 'targets[0]', code: 'UNKNOWN_COLUMN' }, { where: 'targets[0]', code: 'UNSUPPORTED_FIELD' }],
    });
    expect(await act('save-draft-mapping', { jobId, mappingJson: 'not json' })).toMatchObject({ saved: false });
    expect(await call('getMapping', { jobId })).toMatchObject({ mapping: null });
  });

  it('writes export SQL, or says what is missing', async () => {
    const ask = { recipe: 'customFieldValuesWide', database: 'Postgres', fieldNames: 'Risk level, Review date', projectKeys: 'ACME', includeInactiveUsers: 'false' };
    const reply = await act('generate-export-sql', ask);
    expect(reply).toMatchObject({ recipe: 'Custom field values', database: 'PostgreSQL', sql: expect.stringMatching(/^-- Salvage recipe .*READ-ONLY[^]+cf\.cfname IN \('Risk level', 'Review date'\)/) as unknown });
    expect(await act('generate-export-sql', { ...ask, projectKeys: '' })).toEqual({ sql: null, problems: ['Enter at least one project key, for example ACME.'] });
    expect(await act('generate-export-sql', { ...ask, fieldNames: Array.from({ length: 48 }, (_, i) => `Some longer field name ${i}`).join() })).toMatchObject({ note: expect.stringContaining('Recipes tab') as unknown });
    expect(await act('generate-export-sql', { recipe: 'userMap', database: 'mysql', includeInactiveUsers: true })).toMatchObject({ sql: expect.not.stringContaining('active =') as unknown });
    expect(await say('generate-export-sql', { ...ask, database: 'oracle' })).toContain('postgresql and mysql only');
    expect(await say('generate-export-sql', { ...ask, recipe: 'everything' })).toContain('issueIdMap');
    expect(jira().calls).toEqual([]);
  });

  it('answers wrong IDs, other runs and Jira failures in plain words', async () => {
    expect(await say('get-import-profile', { jobId: 'latest' })).toContain('list-imports');
    expect(await say('get-import-profile', { jobId: '11111111-1111-4111-8111-111111111111' })).toContain('didn’t find that ID');
    expect(await say('get-field-options', { fieldId: 'customfield_1' })).toContain('didn’t find that ID');
    expect(await say('get-dry-run-report')).toContain('no dry run yet');
    jira().failures.push({ status: 403 });
    expect(await say('list-jira-fields')).toContain('HTTP 403');

    const jobId = await upload();
    await approve(jobId);
    const dry = await start(jobId);
    await drain();
    const applied = await call<{ runId: string }>('startRun', { jobId, kind: 'APPLY', parentRunId: dry.runId, confirmed: true });
    expect(await say('get-dry-run-report', { runId: applied.runId })).toContain('isn’t a dry run');
    expect(await act('get-dry-run-report')).toMatchObject({ runId: dry.runId });
  });
});
