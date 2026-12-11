/**
 * Upload limits (SPEC §2, ADR-009). The browser checks them first for a friendly error; the
 * resolvers check them again with zod, so a hand-made request can't bypass them.
 */
export const LIMITS = {
  /** Data rows per file, not counting the header. */
  maxRows: 20_000,
  maxColumns: 50,
  maxColumnNameLength: 100,
  /** ADR-009: keeps a few uploads from filling the 128 MiB development database. */
  maxFileBytes: 25 * 1024 * 1024,
  /** Rows per resolver call, as UTF-8 JSON. The front-end invoke limit is 500 KB (FORGE-NOTES). */
  maxChunkBytes: 400_000,
  /** One stored row (`source_rows.data_json` is TEXT, 65,535 bytes), with headroom. */
  maxRowJsonBytes: 60_000,
  maxLookupEntries: 100_000,
  /** `lookups.from_value` / `to_value` are VARCHAR(255). */
  maxLookupValueLength: 255,
  /** Profile values shown to people and to Rovo are cut to this many characters (05-SECURITY T2). */
  sampleLength: 50,
  topValues: 5,
  samples: 5,
} as const;

/** UTF-8 byte length of a string, without allocating a buffer. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else bytes += 3;
  }
  return bytes;
}

/** Cuts a value to at most `max` characters (code points), ending in "…" when cut. */
export function truncate(text: string, max: number = LIMITS.sampleLength): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return `${chars.slice(0, max - 1).join('')}…`;
}
