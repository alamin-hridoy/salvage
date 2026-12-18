import { isJsonObject, type Json } from '../json';

/** Inline nodes for one paragraph: text split by hard breaks (ADF text nodes can't be empty). */
function inline(paragraph: string): Json[] {
  const nodes: Json[] = [];
  paragraph.split('\n').forEach((line, i) => {
    if (i > 0) nodes.push({ type: 'hardBreak' });
    if (line !== '') nodes.push({ type: 'text', text: line });
  });
  return nodes;
}

/** Plain text → an ADF document, one paragraph per blank-line-separated block (SPEC §3). */
export function textToAdf(text: string): Json {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.trim() !== '');
  return { type: 'doc', version: 1, content: paragraphs.map((p) => ({ type: 'paragraph', content: inline(p) })) };
}

/**
 * Drops what Jira adds when it stores a document (`localId`, null attributes, empty `attrs` and
 * `marks`), so a value Salvage wrote compares equal when it is read back.
 */
export function normalizeAdf(node: Json): Json {
  if (Array.isArray(node)) return node.map(normalizeAdf);
  if (!isJsonObject(node)) return node;
  const out: Record<string, Json> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'attrs' && isJsonObject(value)) {
      const attrs = Object.fromEntries(Object.entries(value).filter(([name, v]) => name !== 'localId' && v !== null));
      if (Object.keys(attrs).length > 0) out.attrs = normalizeAdf(attrs);
    } else if (key === 'marks' && Array.isArray(value) && value.length === 0) {
      continue;
    } else {
      out[key] = normalizeAdf(value);
    }
  }
  return out;
}

/** Readable text of an ADF document, for the before/after columns of the report. */
export function adfToText(node: Json): string {
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (!isJsonObject(node)) return '';
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return ' ';
  if (node.type === 'doc') return (Array.isArray(node.content) ? node.content : []).map(adfToText).join(' ').trim();
  return adfToText(node.content ?? null);
}
