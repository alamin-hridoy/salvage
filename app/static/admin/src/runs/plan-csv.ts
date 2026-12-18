import Papa from 'papaparse';
import { getRunCells, type RunCell, type RunReport } from '../api';

/** The largest page getRunCells allows. */
const PAGE = 500;

export type PlanTargets = RunReport['targets'];

/** Every cell of a run, page by page. */
export async function fetchCells(runId: string, onProgress: (done: number) => void): Promise<RunCell[]> {
  const cells: RunCell[] = [];
  let at: { afterRow: number; afterTarget: number } | null = { afterRow: 0, afterTarget: -1 };
  while (at !== null) {
    const page = await getRunCells({ runId, status: null, code: null, ...at, limit: PAGE });
    cells.push(...page.cells);
    onProgress(cells.length);
    at = page.next;
  }
  return cells;
}

/**
 * The plan as CSV. `escapeFormulae` stops a spreadsheet from running a cell that starts with `=`, and
 * the leading byte order mark makes Excel read it as UTF-8.
 */
export function planCsv(cells: readonly RunCell[], targets: PlanTargets): string {
  const fields = ['row', 'issue', 'column', 'target', 'status', 'code', 'reason', 'before', 'after'];
  const data = cells.map((c) => {
    const target = targets[c.targetIdx];
    return [c.rowNo, c.issueKey ?? '', target?.column ?? '', target?.label ?? '', c.status, c.code ?? '', c.detail ?? '', c.beforeText ?? '', c.afterText ?? ''];
  });
  return `\uFEFF${Papa.unparse({ fields, data }, { escapeFormulae: true })}`;
}
