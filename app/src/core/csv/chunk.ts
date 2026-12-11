import { LIMITS, utf8Length } from './limits';

export interface RowChunk {
  /** 1-based row number of the first row in this chunk (the header isn't a row). */
  startRowNo: number;
  rows: string[][];
  /** UTF-8 bytes of the rows as JSON. */
  bytes: number;
}

export type ChunkResult =
  | { ok: true; chunks: RowChunk[] }
  | { ok: false; code: 'ROW_TOO_LARGE'; rowNo: number; bytes: number; max: number };

export interface ChunkOptions {
  maxChunkBytes?: number;
  maxRowBytes?: number;
  /** Bytes reserved for the rest of the request (job ID, start row, JSON keys). */
  envelopeBytes?: number;
}

/**
 * Splits rows into chunks that each fit one resolver call. Every row must also fit one
 * `source_rows.data_json` cell, so an oversized row fails the whole upload with its row number.
 */
export function chunkRows(rows: readonly (readonly string[])[], options: ChunkOptions = {}): ChunkResult {
  const {
    maxChunkBytes = LIMITS.maxChunkBytes,
    maxRowBytes = LIMITS.maxRowJsonBytes,
    envelopeBytes = 512,
  } = options;
  const budget = maxChunkBytes - envelopeBytes;
  const chunks: RowChunk[] = [];
  let current: RowChunk | null = null;

  for (let i = 0; i < rows.length; i += 1) {
    const row = [...(rows[i] ?? [])];
    const rowNo = i + 1;
    const rowBytes = utf8Length(JSON.stringify(row));
    if (rowBytes > maxRowBytes || rowBytes + 2 > budget) {
      return { ok: false, code: 'ROW_TOO_LARGE', rowNo, bytes: rowBytes, max: Math.min(maxRowBytes, budget - 2) };
    }
    // +1 for the comma between rows, +2 for the array brackets of an empty chunk.
    if (current === null || current.bytes + rowBytes + 1 > budget) {
      current = { startRowNo: rowNo, rows: [], bytes: 2 };
      chunks.push(current);
      current.bytes += rowBytes;
    } else {
      current.bytes += rowBytes + 1;
    }
    current.rows.push(row);
  }
  return { ok: true, chunks };
}
