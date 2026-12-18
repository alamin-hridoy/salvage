import { describe, expect, it } from 'vitest';
import { parseRunnerEvent } from '../../../src/core/runner/events';

const RUN_ID = '0b9f3c5e-8a4e-4c1b-9f5e-2d7a6c3b1e40';

describe('parseRunnerEvent', () => {
  it('accepts migrate', () => {
    expect(parseRunnerEvent({ kind: 'migrate' })).toEqual({ kind: 'migrate' });
  });

  it('accepts ping with a UUID runId', () => {
    expect(parseRunnerEvent({ kind: 'ping', runId: RUN_ID })).toEqual({ kind: 'ping', runId: RUN_ID });
  });

  it('accepts run with a UUID runId and nothing else', () => {
    expect(parseRunnerEvent({ kind: 'run', runId: RUN_ID })).toEqual({ kind: 'run', runId: RUN_ID });
    expect(parseRunnerEvent({ kind: 'run', runId: RUN_ID, cursor: 5 })).toBeNull();
  });

  it.each([
    ['unknown kind', { kind: 'apply' }],
    ['ping without runId', { kind: 'ping' }],
    ['ping with a non-UUID runId', { kind: 'ping', runId: 'run-1' }],
    ['extra keys (no smuggled data)', { kind: 'ping', runId: RUN_ID, data: ['cell'] }],
    ['no kind', {}],
    ['null', null],
    ['a string', 'migrate'],
  ])('rejects %s', (_label, body) => {
    expect(parseRunnerEvent(body)).toBeNull();
  });
});
