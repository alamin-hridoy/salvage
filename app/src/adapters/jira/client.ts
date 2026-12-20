import api, { type Route } from '@forge/api';
import { z } from 'zod';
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

const ErrorBody = z.object({ errorMessages: z.array(z.string()).optional(), errors: z.record(z.string(), z.string()).optional() });

/** Jira understood a write and refused it, so nothing was changed. The texts can hold user data: redact before storing. */
export class JiraRejection extends JiraError {
  constructor(
    status: number,
    readonly general: string,
    readonly byField: Readonly<Record<string, string>>,
  ) {
    super(status);
    this.name = 'JiraRejection';
  }
}

/** Answers to a write that are about this one request. Anything else stops the batch, and the run resumes later. */
const REJECTED: readonly number[] = [400, 403, 404, 409, 413, 422];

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

interface RequestInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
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

  /** A change. Throws `JiraRejection` when Jira refuses it. The answer's body isn't needed (edits return 204). */
  async write(method: 'PUT' | 'DELETE', path: Route, body?: unknown): Promise<void> {
    const response = await this.request(path, {
      method,
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, REJECTED);
    if (response.ok) return;
    const parsed = ErrorBody.safeParse(await response.json().catch(() => null));
    throw new JiraRejection(response.status, parsed.data?.errorMessages?.join(' ') ?? '', parsed.data?.errors ?? {});
  }

  private async send<S extends z.ZodType>(path: Route, schema: S, init: RequestInit): Promise<z.infer<S>> {
    return schema.parse(await (await this.request(path, init)).json());
  }

  /** Returns a successful answer, or one with a status in `accepted`. Everything else is retried or thrown. */
  private async request(path: Route, init: RequestInit, accepted: readonly number[] = []) {
    const { actor, maxWaitMs, sleep = defaultSleep, random = Math.random } = this.options;
    for (let attempt = 1; ; attempt += 1) {
      const response = await slot(() => (actor === 'user' ? api.asUser() : api.asApp()).requestJira(path, init));
      if (response.ok) return response;
      const { status } = response;
      if (accepted.includes(status)) {
        log('jira_rejected', { status });
        return response;
      }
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
