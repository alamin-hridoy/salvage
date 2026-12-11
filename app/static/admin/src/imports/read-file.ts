import Papa from 'papaparse';
import { validateHeader, type HeaderIssue } from '../../../../src/core/csv/header';
import { LIMITS } from '../../../../src/core/csv/limits';
import { alignRows } from '../../../../src/core/csv/rows';

export type Delimiter = 'auto' | ',' | ';' | '\t' | '|';

export interface ParsedCsv {
  fileName: string;
  fileBytes: number;
  /** SHA-256 of the file bytes as uploaded (before the BOM is stripped), lowercase hex. */
  sha256: string;
  delimiter: string;
  header: string[];
  rows: string[][];
}

export type ReadError =
  | { code: 'FILE_TOO_LARGE'; max: number }
  | { code: 'EMPTY_FILE' }
  | { code: 'NOT_UTF8' }
  | { code: 'PARSE_ERROR'; rowNo: number | null }
  | { code: 'BAD_HEADER'; issues: HeaderIssue[] }
  | { code: 'NO_ROWS' }
  | { code: 'TOO_MANY_ROWS'; count: number; max: number }
  | { code: 'TOO_MANY_CELLS'; rowNo: number; cells: number; expected: number };

export type ReadResult = { ok: true; csv: ParsedCsv } | { ok: false; error: ReadError };

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Reads a CSV in the browser (SPEC §2 item 1): size limit, SHA-256, UTF-8 only, BOM stripped,
 * papaparse with empty lines skipped, header checked, rows aligned to the header.
 * Parses without papaparse's `header: true`, which silently renames duplicate column names;
 * the header row is checked by `validateHeader` instead.
 */
export async function readCsvFile(file: File, delimiter: Delimiter = 'auto'): Promise<ReadResult> {
  if (file.size > LIMITS.maxFileBytes) return { ok: false, error: { code: 'FILE_TOO_LARGE', max: LIMITS.maxFileBytes } };
  if (file.size === 0) return { ok: false, error: { code: 'EMPTY_FILE' } };
  const bytes = await file.arrayBuffer();
  const sha256 = await sha256Hex(bytes);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: { code: 'NOT_UTF8' } };
  }
  if (text.startsWith('﻿')) text = text.slice(1);

  const parsed = Papa.parse<string[]>(text, {
    header: false,
    skipEmptyLines: 'greedy',
    delimiter: delimiter === 'auto' ? '' : delimiter,
    worker: false,
  });
  // A one-column file has no delimiter to detect; that isn't an error.
  const fatal = parsed.errors.find((e) => e.code !== 'UndetectableDelimiter');
  if (fatal !== undefined) {
    // papaparse rows are 0-based and include the header; ours are 1-based data rows.
    return { ok: false, error: { code: 'PARSE_ERROR', rowNo: fatal.row === undefined ? null : fatal.row } };
  }
  const [rawHeader, ...rawRows] = parsed.data;
  const header = validateHeader(rawHeader ?? []);
  if (!header.ok) return { ok: false, error: { code: 'BAD_HEADER', issues: header.issues } };
  if (rawRows.length === 0) return { ok: false, error: { code: 'NO_ROWS' } };
  if (rawRows.length > LIMITS.maxRows) {
    return { ok: false, error: { code: 'TOO_MANY_ROWS', count: rawRows.length, max: LIMITS.maxRows } };
  }
  const aligned = alignRows(header.header.length, rawRows);
  if (!aligned.ok) {
    return { ok: false, error: { code: aligned.code, rowNo: aligned.rowNo, cells: aligned.cells, expected: aligned.expected } };
  }
  return {
    ok: true,
    csv: {
      fileName: file.name,
      fileBytes: file.size,
      sha256,
      delimiter: parsed.meta.delimiter,
      header: header.header,
      rows: aligned.rows,
    },
  };
}
