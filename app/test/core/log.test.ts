import { describe, expect, it, vi } from 'vitest';
import { log, logLine } from '../../src/core/log';

const parse = (line: string): Record<string, unknown> => JSON.parse(line) as Record<string, unknown>;

describe('logLine', () => {
  it('emits the event and allowed fields as JSON', () => {
    expect(parse(logLine('runner_ping', { runId: 'r-1', count: 3, ok: true, code: null }))).toEqual({
      event: 'runner_ping',
      runId: 'r-1',
      count: 3,
      ok: true,
      code: null,
    });
  });

  it('drops keys outside the allowlist, such as cell values, emails and account IDs', () => {
    const sneaky = { runId: 'r-1', data: ['cell'], before: 'x', after: 'y', email: 'a@b.c', accountId: 'acc', actor: 'acc' };
    expect(parse(logLine('e', sneaky as never))).toEqual({ event: 'e', runId: 'r-1' });
  });

  it('drops non-primitive values even under allowed keys', () => {
    const nested = { count: { before: 'secret' }, code: ['x'], runId: () => 'r' };
    expect(parse(logLine('e', nested as never))).toEqual({ event: 'e' });
  });

  it('truncates long strings to 120 characters', () => {
    const out = parse(logLine('e', { code: 'x'.repeat(500) }));
    expect(out.code).toHaveLength(120);
  });

  it('works with no fields', () => {
    expect(parse(logLine('started'))).toEqual({ event: 'started' });
  });
});

describe('log', () => {
  it('writes one JSON line to console.log', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    log('hello', { count: 1 });
    expect(spy).toHaveBeenCalledWith('{"event":"hello","count":1}');
  });
});
