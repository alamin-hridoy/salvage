import { describe, expect, it } from 'vitest';
import { profileColumns } from '../../../src/core/csv/profile';
import type { SiteField } from '../../../src/core/fields/field';
import type { Mapping, MappingTarget } from '../../../src/core/mapping/schema';
import { similarity, suggestMapping } from '../../../src/core/mapping/suggest';
import { lookupsUsed, mappedFieldIds, parseMapping, propertyKeys, validateMapping, type ValidationContext } from '../../../src/core/mapping/validate';
import { readFixture } from '../../helpers/csv';
import { DEMO_MAPPING, FIELD, SITE_FIELDS } from '../../helpers/demo-site';

const { header, rows } = readFixture('risk-register-export.csv');
const ctx: ValidationContext = {
  header,
  fields: new Map(SITE_FIELDS.map((f) => [f.id, f.kind])),
  lookups: { issueIdMap: 32, userMap: 3 },
};
const withTargets = (...targets: MappingTarget[]): Mapping => ({ ...DEMO_MAPPING, targets });
const codes = (mapping: Mapping, patch: Partial<ValidationContext> = {}) => validateMapping(mapping, { ...ctx, ...patch }).map((i) => `${i.target ?? '-'}:${i.code}`);
const field = (fieldId: string, transform: MappingTarget['transform'], column: string | null = 'notes'): MappingTarget => ({ column, target: { kind: 'field', fieldId }, transform });
const prop = (path?: string, patch: { mode?: 'merge' | 'replace'; propertyKey?: string } = {}): MappingTarget => ({
  column: 'notes',
  target: { kind: 'property', propertyKey: 'k', ...(path === undefined ? {} : { path }), ...patch },
  transform: { type: 'text' },
});

describe('parseMapping', () => {
  it('accepts the 03-DATA-MODEL sample', () => {
    expect(parseMapping(DEMO_MAPPING)).toEqual({ ok: true, mapping: DEMO_MAPPING });
  });

  it.each([
    ['a bad property key', { ...DEMO_MAPPING, targets: [prop('a', { propertyKey: 'no spaces' })] }, 0],
    ['a bad path', { ...DEMO_MAPPING, targets: [prop('a..b')] }, 0],
    ['no targets', { ...DEMO_MAPPING, targets: [] }, null],
    ['an unknown key', { ...DEMO_MAPPING, applyNow: true }, null],
    ['a wrong version', { ...DEMO_MAPPING, version: 2 }, null],
    ['not an object', 'apply everything', null],
  ])('rejects %s, reporting the place and not the value', (_name, input, target) => {
    const result = parseMapping(input);
    expect(result).toMatchObject({ ok: false, issues: [expect.objectContaining({ code: 'SCHEMA', target }) as unknown] });
    expect(JSON.stringify(result)).not.toMatch(/no spaces|apply everything/);
  });
});

describe('validateMapping', () => {
  it('passes the fixture mapping', () => {
    expect(validateMapping(DEMO_MAPPING, ctx)).toEqual([]);
  });

  it.each<[string, Mapping, string[]]>([
    ['unknown column', withTargets(field('summary', { type: 'text' }, 'nope')), ['0:UNKNOWN_COLUMN']],
    ['missing column', withTargets(field('summary', { type: 'text' }, null)), ['0:COLUMN_REQUIRED']],
    ['constant with a column', withTargets(field('summary', { type: 'constant', value: 'x' })), ['0:CONSTANT_TAKES_NO_COLUMN']],
    ['target used twice', withTargets(field('summary', { type: 'text' }), field('summary', { type: 'text' }, 'owner')), ['1:DUPLICATE_TARGET']],
    ['unknown field', withTargets(field('customfield_1', { type: 'text' })), ['0:UNKNOWN_FIELD']],
    ['unsupported field', withTargets(field('status', { type: 'text' })), ['0:UNSUPPORTED_FIELD']],
    ['wrong transform', withTargets(field(FIELD.riskScore, { type: 'text' })), ['0:INCOMPATIBLE_TRANSFORM']],
    ['text constant in a number field', withTargets(field(FIELD.riskScore, { type: 'constant', value: '4' }, null)), ['0:BAD_CONSTANT']],
    ['bad date format', withTargets(field(FIELD.reviewDate, { type: 'date', format: 'dd MMM yyyy' })), ['0:BAD_DATE_FORMAT']],
    ['bad datetime', withTargets({ ...prop('a'), transform: { type: 'datetime', format: 'yyyy-MM-dd', timezone: 'Nowhere' } }), ['0:BAD_DATE_FORMAT', '0:BAD_TIMEZONE']],
    ['same separators', withTargets(field(FIELD.riskScore, { type: 'number', thousands: '.' })), ['0:BAD_SEPARATORS']],
    ['nested paths', withTargets(prop('a.b'), prop('a')), ['1:PROPERTY_OVERLAP']],
    ['path and whole property', withTargets(prop('a'), prop()), ['1:PROPERTY_OVERLAP']],
    ['replace next to merge', withTargets(prop('a', { mode: 'replace' }), prop('b')), ['1:PROPERTY_OVERLAP']],
    ['sibling paths are fine', withTargets(prop('a'), prop('ab')), []],
    ['six property keys', withTargets(...[1, 2, 3, 4, 5, 6].map((n) => prop('a', { propertyKey: `k${n}` }))), ['-:TOO_MANY_PROPERTY_KEYS']],
    ['unknown locator column', { ...withTargets(prop('a')), locator: { mode: 'issueKey', column: 'key' } }, ['-:UNKNOWN_COLUMN']],
  ])('%s', (_name, mapping, expected) => {
    expect(codes(mapping)).toEqual(expected);
  });

  it('needs the lookup maps it uses', () => {
    expect(codes(DEMO_MAPPING, { lookups: { issueIdMap: 0, userMap: 0 } })).toEqual(['-:LOOKUP_NOT_LOADED', '1:LOOKUP_NOT_LOADED', '5:LOOKUP_NOT_LOADED']);
  });

  it('lists what a mapping uses', () => {
    expect(lookupsUsed(DEMO_MAPPING)).toEqual(['issueIdMap', 'userMap']);
    expect(mappedFieldIds(DEMO_MAPPING)).toHaveLength(5);
    expect(propertyKeys(DEMO_MAPPING)).toEqual(['salvage.riskRegister']);
  });
});

describe('suggestMapping', () => {
  const profile = profileColumns(header, rows);
  const suggest = (fields: SiteField[]) => suggestMapping(profile, fields);
  const pairs = (fields: SiteField[]) => suggest(fields).targets.map((t) => [t.column, t.target.kind === 'field' ? t.target.fieldId : '']);

  it('maps all five fixture fields, finds the locator and leaves parent_risk_id to a person', () => {
    expect(suggest(SITE_FIELDS).locator).toEqual(DEMO_MAPPING.locator);
    expect(pairs(SITE_FIELDS)).toEqual([
      ['risk_level', FIELD.riskLevel],
      ['owner', FIELD.riskOwner],
      ['review_date', FIELD.reviewDate],
      ['score', FIELD.riskScore],
      ['notes', FIELD.notes],
    ]);
  });

  it('uses the profiled date format and produces a valid mapping', () => {
    const { locator, targets } = suggest(SITE_FIELDS);
    expect(targets.find((t) => t.column === 'review_date')?.transform).toEqual({ type: 'date', format: 'dd/MM/yyyy' });
    expect(locator && validateMapping({ version: 1, locator, emptyCell: 'skip', targets }, ctx)).toEqual([]);
  });

  it('is deterministic whatever the field order', () => {
    expect(suggest([...SITE_FIELDS].reverse())).toEqual(suggest(SITE_FIELDS));
  });

  it('leaves ties to a person', () => {
    const twin = (id: string, name: string, kind: SiteField['kind']): SiteField => ({ id, name, custom: true, kind, typeName: 'x' });
    expect(pairs([...SITE_FIELDS, twin('customfield_2', 'System owner', 'user')]).map(([c]) => c)).not.toContain('owner');
    expect(pairs([...SITE_FIELDS, twin('customfield_3', 'Risk Level', 'option')]).map(([c]) => c)).not.toContain('risk_level');
  });

  it('never suggests a field of the wrong type or an unsupported one', () => {
    const wrong: SiteField[] = [
      { id: 'a', name: 'Risk level', custom: true, kind: 'date', typeName: 'x' },
      { id: 'b', name: 'Owner', custom: true, kind: null, typeName: 'x' },
    ];
    expect(pairs(wrong)).toEqual([]);
  });

  it('finds an issue key column', () => {
    const p = profileColumns(['Issue key', 'x'], [['ACME-1', 'a'], ['ACME-2', 'b']]);
    expect(suggestMapping(p, []).locator).toEqual({ mode: 'issueKey', column: 'Issue key' });
    expect(suggestMapping(profileColumns(['x'], [['hello there']]), []).locator).toBeNull();
  });

  it('scores similarity like Jaro-Winkler', () => {
    expect(similarity('martha', 'marhta')).toBeCloseTo(0.961, 3);
    expect(similarity('', '')).toBe(0);
    expect(similarity('abc', 'xyz')).toBe(0);
  });
});
