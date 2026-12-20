import type { Json } from '../json';
import { valueKey, type ValueKind } from '../plan/normalize';

export type WriteMode = 'APPLY' | 'ROLLBACK';

export interface Values {
  /** In Jira right now. */
  current: Json | undefined;
  /** What Salvage last saw or wrote there: the only value it may overwrite. */
  expected: Json | undefined;
  wanted: Json | undefined;
}

export type Verdict =
  | 'WRITE'
  /** An earlier attempt of this run wrote it, then stopped before recording that. */
  | 'ALREADY_WRITTEN'
  /** Rollback only: the old value is back already, so there is nothing to undo. */
  | 'ALREADY_EQUAL'
  | 'DRIFT';

/**
 * SPEC §6 and §7: a value is overwritten only while it is still the expected one, so an edit made by
 * anyone else always wins. `resumed` means this run had started writing the cell before it stopped.
 */
export function judge(mode: WriteMode, kind: ValueKind, { current, expected, wanted }: Values, resumed: boolean): Verdict {
  const now = valueKey(kind, current);
  if (now === valueKey(kind, expected)) return 'WRITE';
  if (now !== valueKey(kind, wanted)) return 'DRIFT';
  if (resumed) return 'ALREADY_WRITTEN';
  return mode === 'ROLLBACK' ? 'ALREADY_EQUAL' : 'DRIFT';
}
