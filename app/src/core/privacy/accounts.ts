import type { ColumnProfile } from '../csv/profile';
import { truncate } from '../csv/limits';
import { canonicalJson, isJsonObject, type Json } from '../json';
import { lookupKey } from '../lookups/lookup';
import type { Mapping } from '../mapping/schema';

/**
 * Personal data reporting (ADR-014). Atlassian's own ID for "nobody" takes the place of a closed
 * account. It must never be reported (FORGE-NOTES V46).
 */
export const NO_ACCOUNT = 'unknown';
export const CLOSED_TEXT = 'Closed account';

const ACCOUNT_ID_RE = /^[A-Za-z0-9:-]{1,128}$/;

/** False for the app itself in the audit trail, and for an actor Forge didn't name. */
export const isPerson = (id: string): boolean => ACCOUNT_ID_RE.test(id) && id !== NO_ACCOUNT && id !== 'salvage';

/** A user value as `cells` stores it. */
export const userJson = (accountId: string): string => canonicalJson({ accountId });

/** The person in a stored user value; null for anything else. */
export function personIn(json: string): string | null {
  const value = JSON.parse(json) as Json;
  if (!isJsonObject(value) || Object.keys(value).length !== 1) return null;
  return typeof value.accountId === 'string' && isPerson(value.accountId) ? value.accountId : null;
}

/** A user value whose account was closed. Writing it would lose or damage the field. */
export const isErasedUser = (value: Json | undefined): boolean => isJsonObject(value) && value.accountId === NO_ACCOUNT;

export interface Sighting {
  accountId: string;
  at: Date;
}
export interface AccountReport {
  accountId: string;
  updatedAt: string;
}

/** One line per person, with the oldest time: Atlassian asks for the age of the oldest copy. */
export function reportFor(sightings: readonly Sighting[]): AccountReport[] {
  const oldest = new Map<string, Date>();
  for (const { accountId, at } of sightings) {
    const known = oldest.get(accountId);
    if (isPerson(accountId) && (known === undefined || at < known)) oldest.set(accountId, at);
  }
  return [...oldest].map(([accountId, at]) => ({ accountId, updatedAt: at.toISOString() }));
}

/** Position of the file column a target reads people from; null if it doesn't. */
export function userColumn(mapping: Mapping, header: readonly string[], targetIdx: number): number | null {
  const target = mapping.targets[targetIdx];
  if (target?.transform.type !== 'user' || target.column === null) return null;
  const index = header.indexOf(target.column);
  return index === -1 ? null : index;
}

const names = (keys: ReadonlySet<string>, cell: string) => keys.has(lookupKey('userMap', cell));

/** The row without these people in these columns, or null if it doesn't name them. */
export function eraseFromRow(cells: readonly string[], columns: ReadonlySet<number>, keys: ReadonlySet<string>): string[] | null {
  const hit = (cell: string, i: number) => columns.has(i) && names(keys, cell);
  return cells.some(hit) ? cells.map((cell, i) => (hit(cell, i) ? '' : cell)) : null;
}

/** The same for the column profile, which keeps a few values cut to 50 characters. */
export function eraseFromColumn(column: ColumnProfile, keys: ReadonlySet<string>): ColumnProfile {
  const cut = new Set([...keys].map((key) => truncate(key)));
  return { ...column, top: column.top.filter((t) => !names(cut, t.value)), samples: column.samples.filter((s) => !names(cut, s)) };
}
