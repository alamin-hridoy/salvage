export type AlignResult = { ok: true; rows: string[][] } | { ok: false; code: 'TOO_MANY_CELLS'; rowNo: number; cells: number; expected: number };

/**
 * Makes every row exactly as wide as the header. Spreadsheets often drop trailing empty cells, so
 * short rows are padded with ''. Extra cells are dropped only when they're empty; a non-empty
 * extra cell means the row doesn't line up with the header (often a delimiter or quoting
 * problem), so the file is refused with the 1-based row number.
 */
export function alignRows(width: number, rows: readonly (readonly string[])[]): AlignResult {
  const out: string[][] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    if (row.length > width && row.slice(width).some((cell) => cell.trim() !== '')) {
      return { ok: false, code: 'TOO_MANY_CELLS', rowNo: i + 1, cells: row.length, expected: width };
    }
    const aligned = row.slice(0, width);
    while (aligned.length < width) aligned.push('');
    out.push(aligned);
  }
  return { ok: true, rows: out };
}
