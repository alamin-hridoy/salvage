import { EMAIL_RE } from '../csv/profile';
import { truncate } from '../csv/limits';
import type { FieldOption } from '../fields/field';
import type { Json } from '../json';
import { ISSUE_KEY_RE } from '../locate/locator';
import { lookupKey } from '../lookups/lookup';
import type { Transform } from '../mapping/schema';
import type { ErrorCode } from '../plan/codes';
import { displayJson, displayText, type ValueKind } from '../plan/normalize';
import { textToAdf } from './adf';
import { parseDateText, parseDateTimeText } from './date-format';

export type UserLookup = { kind: 'found'; accountId: string; displayName: string } | { kind: 'unknown' } | { kind: 'ambiguous' };

export interface TransformContext {
  kind: ValueKind;
  options: readonly FieldOption[];
  issueIdMap: ReadonlyMap<string, string>;
  userMap: ReadonlyMap<string, string>;
  user: (email: string) => UserLookup;
}

/** `value` is the write form; `text` is what the report shows. */
export type TransformResult = { ok: true; value: Json; text: string } | { ok: false; code: ErrorCode; detail: string };

const fail = (code: ErrorCode, detail: string): TransformResult => ({ ok: false, code, detail });
const done = (value: Json, text?: string): TransformResult => ({ ok: true, value, text: text ?? displayJson(value) });
const quote = (value: string) => `“${truncate(value)}”`;

function textValue(value: string, ctx: TransformContext): TransformResult {
  return done(ctx.kind === 'paragraph' ? textToAdf(value) : value, displayText(value));
}

export function parseNumber(value: string, decimal: '.' | ',' = '.', thousands?: string): number | null {
  let text = value;
  if (thousands !== undefined && thousands !== decimal) {
    const [whole = '', ...rest] = text.split(decimal);
    const groups = whole.replace(/^[+-]/, '').split(thousands);
    const grouped = groups.length === 1 || groups.every((g, i) => (i === 0 ? /^\d{1,3}$/ : /^\d{3}$/).test(g));
    if (!grouped) return null;
    text = [whole.split(thousands).join(''), ...rest].join(decimal);
  }
  if (decimal === ',') {
    if (text.includes('.')) return null;
    text = text.replace(',', '.');
  }
  if (!/^[+-]?(\d+(\.\d+)?|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function matchOption(value: string, transform: Extract<Transform, { type: 'option' }>, options: readonly FieldOption[]): TransformResult {
  const fold = (s: string) => (transform.caseInsensitive === false ? s.trim() : s.trim().toLowerCase());
  const mapped = Object.entries(transform.optionMap ?? {}).find(([from]) => fold(from) === fold(value))?.[1] ?? value;
  const matches = options.filter((o) => fold(o.value) === fold(mapped));
  const option = matches.find((o) => o.value === mapped && !o.disabled) ?? matches.find((o) => !o.disabled) ?? matches[0];
  if (option === undefined) return fail('UNKNOWN_OPTION', `${quote(mapped)} isn’t an option of this field.`);
  if (option.disabled) return fail('OPTION_DISABLED', `The option ${quote(option.value)} is disabled.`);
  return done({ id: option.id }, displayText(option.value));
}

/** The email a user cell stands for: through the user map, or the cell itself when it is an email. */
export function emailFor(cell: string, userMap: ReadonlyMap<string, string>): string | null {
  const value = cell.trim();
  return userMap.get(lookupKey('userMap', value)) ?? (EMAIL_RE.test(value) ? value : null);
}

function parseLabels(value: string, delimiter: string): TransformResult {
  const labels = [...new Set(value.split(delimiter).map((l) => l.trim()).filter((l) => l !== ''))];
  const bad = labels.find((l) => /\s/.test(l));
  return bad === undefined ? done(labels) : fail('BAD_LABEL', `The label ${quote(bad)} contains a space.`);
}

const TRUE_RE = /^(true|yes|y|1)$/i;
const FALSE_RE = /^(false|no|n|0)$/i;

/** One non-empty cell → its write form (SPEC §4). Pure: lookups and Jira state come in through `ctx`. */
export function transformCell(transform: Transform, raw: string, ctx: TransformContext): TransformResult {
  if (transform.type === 'constant') {
    return typeof transform.value === 'string' ? textValue(transform.value, ctx) : done(transform.value);
  }
  const value = transform.trim === false ? raw : raw.trim();
  switch (transform.type) {
    case 'text':
      if (transform.maxLength !== undefined && value.length > transform.maxLength) {
        return fail('TOO_LONG', `The value has ${value.length} characters; the limit is ${transform.maxLength}.`);
      }
      return textValue(value, ctx);
    case 'number': {
      const number = parseNumber(value, transform.decimal, transform.thousands);
      return number === null ? fail('BAD_NUMBER', `${quote(value)} isn’t a number.`) : done(number);
    }
    case 'date': {
      const date = parseDateText(value, transform.format);
      return date === null ? fail('BAD_DATE', `${quote(value)} isn’t a real date in the format ${transform.format}.`) : done(date);
    }
    case 'datetime': {
      const moment = parseDateTimeText(value, transform.format, transform.timezone);
      return moment === null ? fail('BAD_DATE', `${quote(value)} isn’t a real date and time in the format ${transform.format}.`) : done(moment);
    }
    case 'option':
      return matchOption(value, transform, ctx.options);
    case 'labels':
      return parseLabels(value, transform.delimiter ?? ';');
    case 'user': {
      const email = emailFor(value, ctx.userMap);
      if (email === null) return fail('UNKNOWN_USER', `${quote(value)} isn’t in the user map.`);
      const user = ctx.user(email);
      if (user.kind === 'found') return done({ accountId: user.accountId }, displayText(user.displayName));
      if (user.kind === 'ambiguous') return fail('AMBIGUOUS_USER', `The email mapped to ${quote(value)} matches more than one account.`);
      return fail('UNKNOWN_USER', `The email mapped to ${quote(value)} doesn’t match an active Jira account.`);
    }
    case 'url':
      return URL.canParse(value) && /^https?:\/\//i.test(value) ? done(value) : fail('BAD_URL', `${quote(value)} isn’t a web address.`);
    case 'issueRef': {
      const key = /^\d+$/.test(value) ? ctx.issueIdMap.get(value) : ISSUE_KEY_RE.test(value) ? value.toUpperCase() : undefined;
      return key === undefined ? fail('NOT_IN_ID_MAP', `The issue reference ${quote(value)} isn’t in the issue ID map.`) : done(key);
    }
    case 'boolean':
      if (TRUE_RE.test(value)) return done(true);
      return FALSE_RE.test(value) ? done(false) : fail('BAD_BOOLEAN', `${quote(value)} isn’t a yes/no value.`);
    case 'json':
      try {
        return done(JSON.parse(value) as Json);
      } catch {
        return fail('BAD_JSON', 'The cell isn’t valid JSON.');
      }
  }
}
