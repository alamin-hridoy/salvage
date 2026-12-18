import api, { type Route } from '@forge/api';
import type { z } from 'zod';
import { log } from '../../core/log';

/** Never more than 3 Jira requests at once, across everything in this function instance. */
export const MAX_CONCURRENT = 3;
export const MAX_TRIES = 5;

let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next === undefined) running -= 1;
    else next(); // hands the slot over, so `running` stays the same
  }
}

/** A Jira call that didn't succeed. Carries the HTTP status, never the response body. */
export class JiraError extends Error {
  readonly code: string;
  constructor(readonly status: number) {
    super(`Jira answered ${status}`);
    this.name = 'JiraError';
    this.code = `JIRA_${status}`;
  }
}

/** Jira kept answering 429. `retryAfterSeconds` says when to try again. */
export class RateLimitedError extends Error {
  readonly code = 'RATE_LIMITED_GAVE_UP';
  constructor(readonly retryAfterSeconds: number) {
    super('Jira rate limit');
    this.name = 'RateLimitedError';
  }
}

export interface ClientOptions {
  /** `user`: the admin clicking in the page. `app`: background work, which has no user (ADR-004). */
  actor: 'user' | 'app';
  /** The longest single wait it will sit through. A resolver has 25 s in total; the consumer has 900 s. */
  maxWaitMs: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `requestJira` with retries (FORGE-NOTES V20): honours Retry-After, else exponential backoff with jitter. */
export class JiraClient {
  constructor(private readonly options: ClientOptions) {}

  async get<S extends z.ZodType>(path: Route, schema: S): Promise<z.infer<S>> {
    return this.send(path, schema, { method: 'GET', headers: { Accept: 'application/json' } });
  }

  async post<S extends z.ZodType>(path: Route, body: unknown, schema: S): Promise<z.infer<S>> {
    return this.send(path, schema, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  private async send<S extends z.ZodType>(path: Route, schema: S, init: { method: string; headers: Record<string, string>; body?: string }): Promise<z.infer<S>> {
    const { actor, maxWaitMs, sleep = defaultSleep, random = Math.random } = this.options;
    for (let attempt = 1; ; attempt += 1) {
      const response = await slot(() => (actor === 'user' ? api.asUser() : api.asApp()).requestJira(path, init));
      if (response.ok) return schema.parse(await response.json());
      const { status } = response;
      const limited = status === 429;
      if (!limited && status !== 502 && status !== 503 && status !== 504) {
        log('jira_failed', { status });
        throw new JiraError(status);
      }
      const header = Number(response.headers.get('Retry-After') ?? Number.NaN);
      const waitMs = Number.isFinite(header) && header > 0 ? header * 1000 * (1 + random() * 0.1) : 1000 * 2 ** (attempt - 1) * (0.5 + random());
      log('jira_retry', { status, attempt, ms: Math.round(waitMs) });
      if (attempt >= MAX_TRIES || waitMs > maxWaitMs) {
        throw limited ? new RateLimitedError(Math.ceil(waitMs / 1000)) : new JiraError(status);
      }
      await sleep(waitMs);
    }
  }
}

export const userClient = new JiraClient({ actor: 'user', maxWaitMs: 5_000 });
export const appClient = new JiraClient({ actor: 'app', maxWaitMs: 90_000 });
