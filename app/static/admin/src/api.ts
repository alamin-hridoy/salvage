import { invoke } from '@forge/bridge';
import type { HelloData, PingData, ResolverResult } from '../../../src/shared/resolver-types';

export type { HelloData, PingData, ResolverResult };

/**
 * `invoke` is typed `T | { body: T; metadata }`; the wrapped form only comes back when invoke
 * metadata is requested, which we never do. ResolverResult always has `ok` and never `body`.
 */
async function call<T>(key: string): Promise<ResolverResult<T>> {
  const response: unknown = await invoke<ResolverResult<T>>(key);
  if (typeof response === 'object' && response !== null && !('ok' in response) && 'body' in response) {
    return (response as { body: ResolverResult<T> }).body;
  }
  return response as ResolverResult<T>;
}

export const hello = (): Promise<ResolverResult<HelloData>> => call<HelloData>('hello');
export const ping = (): Promise<ResolverResult<PingData>> => call<PingData>('ping');
