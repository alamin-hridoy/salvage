import type { PlannedCell } from './plan';

/**
 * Several rows for the same (issue, target), over cells still waiting to be written (SPEC §5 step 2).
 * Rows can be in different batches, so this runs over the whole run after the last batch (ADR-010).
 */
export interface DuplicateGroup {
  issueId: string;
  targetIdx: number;
  /** Rows in the group, always 2 or more. */
  count: number;
  /** Different values among them. */
  distinct: number;
  firstRowNo: number;
}

export type DuplicateVerdict = 'DUPLICATE_DIFFERENT' | 'DUPLICATE_SAME';

/** Different values: every row is a conflict. Same value: the first row proceeds, later ones do nothing. */
export function duplicateVerdict(group: DuplicateGroup): DuplicateVerdict {
  return group.distinct > 1 ? 'DUPLICATE_DIFFERENT' : 'DUPLICATE_SAME';
}

/** A cell that would be written, or that already has its value. */
export function isPending(cell: Pick<PlannedCell, 'status' | 'code'>): boolean {
  return cell.status === 'OK' || (cell.status === 'NOOP' && cell.code === 'ALREADY_EQUAL');
}

/** In-memory version of the store's grouping query. */
export function findDuplicates(cells: readonly PlannedCell[]): DuplicateGroup[] {
  const groups = new Map<string, { group: DuplicateGroup; keys: Set<string> }>();
  for (const cell of cells) {
    if (cell.issueId === null || !isPending(cell)) continue;
    const id = `${cell.issueId}/${cell.targetIdx}`;
    const entry = groups.get(id) ?? {
      group: { issueId: cell.issueId, targetIdx: cell.targetIdx, count: 0, distinct: 0, firstRowNo: cell.rowNo },
      keys: new Set<string>(),
    };
    entry.keys.add(cell.afterKey ?? '');
    entry.group.count += 1;
    entry.group.distinct = entry.keys.size;
    entry.group.firstRowNo = Math.min(entry.group.firstRowNo, cell.rowNo);
    groups.set(id, entry);
  }
  return [...groups.values()].map((e) => e.group).filter((g) => g.count > 1);
}

/** In-memory version of the store's update. */
export function markDuplicates(cells: readonly PlannedCell[]): PlannedCell[] {
  const groups = new Map(findDuplicates(cells).map((g) => [`${g.issueId}/${g.targetIdx}`, g]));
  return cells.map((cell) => {
    const group = cell.issueId === null || !isPending(cell) ? undefined : groups.get(`${cell.issueId}/${cell.targetIdx}`);
    if (group === undefined) return cell;
    if (duplicateVerdict(group) === 'DUPLICATE_DIFFERENT') return { ...cell, status: 'CONFLICT', code: 'DUPLICATE_DIFFERENT' };
    return cell.rowNo === group.firstRowNo ? cell : { ...cell, status: 'NOOP', code: 'DUPLICATE_SAME' };
  });
}
