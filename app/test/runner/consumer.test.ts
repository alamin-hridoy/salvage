import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AsyncEvent } from '@forge/events';

const mocks = vi.hoisted(() => ({ runMigrations: vi.fn(), push: vi.fn() }));

vi.mock('../../src/adapters/store/migrations', () => ({ runMigrations: mocks.runMigrations }));
vi.mock('@forge/events', () => ({
  Queue: class {
    push = mocks.push;
  },
}));

import { handler as consumer } from '../../src/runner/consumer';
import { handler as lifecycle } from '../../src/runner/lifecycle';
import { handler as privacySchedule } from '../../src/runner/privacy-schedule';

const RUN_ID = '0b9f3c5e-8a4e-4c1b-9f5e-2d7a6c3b1e40';
const event = (body: Record<string, unknown>): AsyncEvent => ({ body, queueName: 'salvage-runs', jobId: 'job-1', eventId: 'ev-1' });

let logs: string[] = [];
beforeEach(() => {
  mocks.runMigrations.mockReset();
  mocks.push.mockReset().mockResolvedValue({ jobId: 'job-2' });
  logs = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    logs.push(line);
  });
});

describe('runner consumer', () => {
  it('runs migrations for a migrate event', async () => {
    mocks.runMigrations.mockResolvedValue(['v001_create_audit']);
    await consumer(event({ kind: 'migrate' }));
    expect(mocks.runMigrations).toHaveBeenCalledTimes(1);
  });

  it('lets a failure propagate so async events retry, but only its code: Forge logs unhandled errors', async () => {
    mocks.runMigrations.mockRejectedValue(Object.assign(new Error("Data too long: 'secret cell'"), { code: 'SQL_EXECUTION_ERROR' }));
    const error = await consumer(event({ kind: 'migrate' })).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'RunnerError', message: 'SQL_EXECUTION_ERROR' });
    expect((error as Error).cause).toBeUndefined();
    expect((error as Error).stack).not.toContain('secret cell');
  });

  it('drops a malformed event without retrying or leaking its body', async () => {
    await expect(consumer(event({ kind: 'run', runId: RUN_ID, data: ['secret cell'] }))).resolves.toBeUndefined();
    expect(mocks.runMigrations).not.toHaveBeenCalled();
    expect(logs.join('\n')).not.toContain('secret cell');
  });
});

describe('lifecycle trigger', () => {
  it('queues a serialised migration', async () => {
    await lifecycle();
    expect(mocks.push).toHaveBeenCalledWith({ body: { kind: 'migrate' }, concurrency: { key: 'salvage-migrate', limit: 1 } });
  });
});

describe('privacy trigger', () => {
  it('queues the account check behind any run', async () => {
    await privacySchedule();
    expect(mocks.push).toHaveBeenCalledWith({ body: { kind: 'privacy' }, concurrency: { key: 'salvage-run', limit: 1 } });
  });
});
