import { describe, expect, it } from 'vitest';
import { profileColumns } from '../../../src/core/csv/profile';
import { defaultTransform } from '../../../src/core/mapping/compat';
import { describeLocator, describeTarget, describeTransform, diffMappings } from '../../../src/core/mapping/describe';
import {
  addRow,
  allowedTransforms,
  applySuggestion,
  chooseTarget,
  kindOf,
  openEditor,
  preview,
  removeRow,
  sameMapping,
  suggestProperty,
  toMapping,
  unmatchedOptions,
  updateRow,
  type EditorRow,
  type EditorState,
} from '../../../src/core/mapping/editor';
import type { Mapping, Target, Transform } from '../../../src/core/mapping/schema';
import { suggestMapping } from '../../../src/core/mapping/suggest';
import { parseMapping } from '../../../src/core/mapping/validate';
import { readFixture } from '../../helpers/csv';
import { DEMO_MAPPING, FIELD, PROPERTY_KEY, RISK_OPTIONS, SITE_FIELDS } from '../../helpers/demo-site';

const { header, rows } = readFixture('risk-register-export.csv');
const profile = profileColumns(header, rows);
const columnOf = (name: string | null) => profile.columns.find((c) => c.name === name) ?? null;
const names = new Map(SITE_FIELDS.map((f) => [f.id, f.name]));
const rowFor = (state: EditorState, column: string | null): EditorRow => {
  const row = state.rows.find((r) => r.column === column);
  if (row === undefined) throw new Error(`no row for ${String(column)}`);
  return row;
};
const toField = (fieldId: string): Target => ({ kind: 'field', fieldId });

describe('openEditor and toMapping', () => {
  it('lists every column and gives back an equal mapping', () => {
    const state = openEditor(header, DEMO_MAPPING);
    expect(state.rows.map((r) => r.column)).toEqual([...header, null]);
    expect(rowFor(state, 'issue_id').target).toBeNull();
    const out = toMapping(state);
    expect(out?.mapping.targets).toHaveLength(7);
    expect([...(out?.mapping.targets ?? [])].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(
      [...DEMO_MAPPING.targets].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
    expect(parseMapping(out?.mapping).ok).toBe(true);
    expect(out?.rowIds).toEqual(state.rows.filter((r) => r.target !== null).map((r) => r.id));
  });

  it('is empty until there is a locator and a target', () => {
    const state = openEditor(header, null);
    expect(state).toMatchObject({ locator: null, emptyCell: 'skip' });
    expect(toMapping(state)).toBeNull();
    expect(toMapping({ ...state, locator: DEMO_MAPPING.locator })).toBeNull();
    expect(toMapping({ ...openEditor(header, DEMO_MAPPING), locator: null })).toBeNull();
  });

  it('keeps a target whose column is missing, so the server can report it', () => {
    const state = openEditor(['a'], { locator: null, targets: [{ column: 'gone', target: toField('summary'), transform: { type: 'text' } }] });
    expect(state.rows.map((r) => r.column)).toEqual(['a', 'gone']);
  });

  it('drops empty option pairs, trims names and lets the server reject half-filled ones', () => {
    const state = openEditor(header, DEMO_MAPPING);
    const id = rowFor(state, 'risk_level').id;
    const withPairs = (optionPairs: { from: string; to: string }[]) => {
      const mapping = toMapping(updateRow(state, id, { optionPairs }))?.mapping;
      return { transform: mapping?.targets[0]?.transform, ok: parseMapping(mapping).ok };
    };
    expect(withPairs([{ from: '', to: '' }])).toEqual({ transform: { type: 'option', caseInsensitive: true }, ok: true });
    expect(withPairs([{ from: ' Critical ', to: 'Severe' }])).toMatchObject({ transform: { optionMap: { Critical: 'Severe' } }, ok: true });
    expect(withPairs([{ from: 'Critical', to: '' }]).ok).toBe(false);
  });

  it('knows whether anything changed', () => {
    const state = openEditor(header, DEMO_MAPPING);
    expect(sameMapping(state, openEditor(header, DEMO_MAPPING))).toBe(true);
    expect(sameMapping(state, { ...state, emptyCell: 'clear' })).toBe(false);
    const blank = openEditor(header, null);
    expect(sameMapping(blank, { ...blank, locator: DEMO_MAPPING.locator })).toBe(false);
  });
});

describe('editing rows', () => {
  it('adds a second target under its column and a fixed value at the end', () => {
    const state = addRow(addRow(openEditor(['a', 'b'], null), 'a'), null);
    expect(state.rows.map((r) => [r.id, r.column, r.transform.type])).toEqual([
      [1, 'a', 'text'],
      [3, 'a', 'text'],
      [2, 'b', 'text'],
      [4, null, 'constant'],
    ]);
    expect(removeRow(state, 3).rows.map((r) => r.id)).toEqual([1, 2, 4]);
  });

  it('picks the transform that fits the target and keeps one that still fits', () => {
    const state = openEditor(header, null);
    const review = chooseTarget(rowFor(state, 'review_date'), toField(FIELD.reviewDate), SITE_FIELDS, columnOf('review_date'));
    expect(review.transform).toEqual({ type: 'date', format: 'dd/MM/yyyy' });
    const asProperty = chooseTarget(review, suggestProperty(state, 'Risk', 'review_date'), SITE_FIELDS, columnOf('review_date'));
    expect(asProperty.transform).toEqual(review.transform);
    expect(chooseTarget(review, toField(FIELD.riskScore), SITE_FIELDS, null).transform).toEqual({ type: 'number' });
    expect(chooseTarget(review, null, SITE_FIELDS, null).target).toBeNull();
    expect(chooseTarget(review, toField('customfield_10099'), SITE_FIELDS, null).transform).toEqual(review.transform);
  });

  it('keeps the option map only for the same field', () => {
    const row = rowFor(openEditor(header, DEMO_MAPPING), 'risk_level');
    expect(chooseTarget(row, toField(FIELD.riskLevel), SITE_FIELDS, null).optionPairs).toEqual([{ from: 'Critical', to: 'Severe' }]);
    expect(chooseTarget(row, toField(FIELD.notes), SITE_FIELDS, null).optionPairs).toEqual([]);
  });

  it('offers fixed values only for rows without a column', () => {
    expect(kindOf(toField(FIELD.notes), SITE_FIELDS)).toBe('paragraph');
    expect(kindOf(toField('nope'), SITE_FIELDS)).toBeNull();
    expect(kindOf(null, SITE_FIELDS)).toBeNull();
    expect(allowedTransforms('paragraph', false)).toEqual(['text']);
    expect(allowedTransforms('paragraph', true)).toEqual(['constant']);
    expect(allowedTransforms('option', true)).toEqual([]);
    expect(allowedTransforms('property', false)).not.toContain('constant');
    expect(allowedTransforms(null, false)).toEqual([]);
  });

  it('suggests a property key from the import name, then reuses the one in the mapping', () => {
    const empty = openEditor(header, null);
    expect(suggestProperty(empty, 'Demo: Risk Register DC 4.2', 'parent_risk_id')).toEqual({ kind: 'property', propertyKey: PROPERTY_KEY, path: 'parentRiskId', mode: 'merge' });
    expect(suggestProperty(empty, 'risk-register-export', 'notes').propertyKey).toBe(PROPERTY_KEY);
    expect(suggestProperty(empty, '???', null)).toMatchObject({ propertyKey: 'salvage.import', path: 'value' });
    expect(suggestProperty(openEditor(header, DEMO_MAPPING), 'x', 'notes').propertyKey).toBe(PROPERTY_KEY);
  });

  it('fills ignored columns with suggestions and leaves chosen ones alone', () => {
    const suggestion = suggestMapping(profile, SITE_FIELDS);
    const fresh = applySuggestion(openEditor(header, null), suggestion);
    expect(fresh.added).toBe(5);
    expect(toMapping(fresh.state)?.mapping).toMatchObject({ locator: DEMO_MAPPING.locator, targets: suggestion.targets });
    expect(applySuggestion(fresh.state, suggestion)).toEqual({ state: fresh.state, added: 0 });

    const blank = openEditor(header, null);
    const chosen = { ...updateRow(blank, rowFor(blank, 'notes').id, { target: toField(FIELD.riskOwner) }), locator: { mode: 'issueKey' as const, column: 'notes' } };
    const { state, added } = applySuggestion(chosen, suggestion);
    expect(added).toBe(3);
    expect(state.locator).toEqual(chosen.locator);
    expect(rowFor(state, 'notes').target).toEqual(toField(FIELD.riskOwner));
    expect(rowFor(state, 'owner').target).toBeNull();

    const twice = applySuggestion(addRow(blank, 'score'), suggestion).state;
    expect(twice.rows.filter((r) => r.column === 'score' && r.target !== null)).toHaveLength(1);
  });

  it('always produces settings the schema accepts, except an empty fixed value', () => {
    const types = [...allowedTransforms('property', false), 'option', 'labels', 'user'] as const;
    for (const type of types) {
      const mapping = { ...DEMO_MAPPING, targets: [{ column: 'notes', target: toField('summary'), transform: defaultTransform(type, null) }] };
      expect(parseMapping(mapping).ok, type).toBe(true);
    }
    expect(defaultTransform('constant', null)).toEqual({ type: 'constant', value: '' });
  });
});

describe('preview', () => {
  const state = openEditor(header, DEMO_MAPPING);
  const lines = (column: string, kind: Parameters<typeof preview>[1], max?: number) => preview(rowFor(state, column), kind, RISK_OPTIONS, columnOf(column), max);

  it('shows problems first', () => {
    const options = lines('risk_level', 'option', 10);
    expect(options[0]).toMatchObject({ ok: false });
    expect(options).toContainEqual({ from: 'Critical', to: 'Severe', ok: true });
    expect(lines('review_date', 'date').every((l) => !l.ok || /^\d{4}-\d{2}-\d{2}$/.test(l.to))).toBe(true);
    expect(lines('notes', 'paragraph').length).toBeLessThanOrEqual(3);
  });

  it('stays empty when it can’t know the answer', () => {
    expect(lines('owner', 'user')).toEqual([]);
    expect(lines('parent_risk_id', 'property')).toEqual([]);
    expect(preview(rowFor(state, 'risk_level'), 'option', null, columnOf('risk_level'))).toEqual([]);
    expect(preview(rowFor(state, null), 'property', [], null)).toEqual([]);
    expect(lines('notes', null)).toEqual([]);
  });

  it('skips values the profile cut short, except for text', () => {
    const [column = null] = profileColumns(['j'], [[`{"a":"${'x'.repeat(60)}"}`]]).columns;
    const row = (transform: Transform): EditorRow => ({ id: 1, column: 'j', target: { kind: 'property', propertyKey: 'k' }, transform, optionPairs: [] });
    expect(preview(row({ type: 'json' }), 'property', [], column)).toEqual([]);
    expect(preview(row({ type: 'text' }), 'property', [], column)).toHaveLength(1);
  });

  it('offers unmatched option values until they are mapped', () => {
    const [draft] = suggestMapping(profile, SITE_FIELDS).targets;
    const row = rowFor(openEditor(header, { locator: null, targets: draft === undefined ? [] : [draft] }), 'risk_level');
    const unmatched = unmatchedOptions(row, RISK_OPTIONS, columnOf('risk_level'));
    expect(unmatched).toContain('Critical');
    expect(unmatched).not.toContain('High');
    const mapped = { ...row, optionPairs: [{ from: 'critical', to: '' }] };
    expect(unmatchedOptions(mapped, RISK_OPTIONS, columnOf('risk_level'))).not.toContain('Critical');
    expect(unmatchedOptions(rowFor(state, 'score'), RISK_OPTIONS, columnOf('score'))).toEqual([]);
  });
});

describe('descriptions and diff', () => {
  it('describes transforms in words', () => {
    const cases: [Transform, string][] = [
      [{ type: 'text' }, 'Text'],
      [{ type: 'text', maxLength: 10, trim: false }, 'Text, at most 10 characters, keeps spaces at the ends'],
      [{ type: 'number', decimal: ',', thousands: '.' }, 'Number, decimal comma, thousands separator “.”'],
      [{ type: 'datetime', format: 'yyyy-MM-dd HH:mm', timezone: 'UTC' }, 'Date and time, yyyy-MM-dd HH:mm, UTC'],
      [{ type: 'option', caseInsensitive: false, optionMap: { A: 'B' } }, 'Option, exact case, A → B'],
      [{ type: 'labels' }, 'Labels, split on “;”, adds to existing labels'],
      [{ type: 'labels', delimiter: ',', labelsMode: 'replace' }, 'Labels, split on “,”, replaces existing labels'],
      [{ type: 'constant', value: true }, 'Fixed value, “true”'],
    ];
    for (const [transform, text] of cases) expect(describeTransform(transform)).toBe(text);
    expect(describeLocator({ mode: 'issueKey', column: 'Key' })).toBe('Key (Cloud issue key)');
    expect(describeTarget({ kind: 'property', propertyKey: 'k', mode: 'replace' }, names)).toBe('k (issue property, replaces the whole value)');
    expect(describeTarget(toField('gone'), names)).toBe('gone');
  });

  it('lists everything as added when nothing was approved before', () => {
    const diff = diffMappings(null, DEMO_MAPPING, names);
    expect(diff).toHaveLength(9);
    expect(diff.every((d) => d.change === 'added')).toBe(true);
    expect(diff).toContainEqual({ change: 'added', what: 'Risk level', now: 'risk_level (Option, Critical → Severe)', was: null });
  });

  it('lists only real changes', () => {
    expect(diffMappings(DEMO_MAPPING, structuredClone(DEMO_MAPPING), names)).toEqual([]);
    const [first, ...others] = DEMO_MAPPING.targets;
    const after: Mapping = {
      ...DEMO_MAPPING,
      emptyCell: 'clear',
      targets: [...others.slice(1), { column: 'notes', target: toField('summary'), transform: { type: 'text' } }, ...(first === undefined ? [] : [{ ...first, transform: { type: 'option' as const } }])],
    };
    expect(diffMappings(DEMO_MAPPING, after, names)).toEqual([
      { change: 'changed', what: 'Empty cells', was: 'Leave the value unchanged', now: 'Clear the value in Jira' },
      { change: 'added', what: 'Summary', was: null, now: 'notes (Text)' },
      { change: 'changed', what: 'Risk level', was: 'risk_level (Option, Critical → Severe)', now: 'risk_level (Option)' },
      { change: 'removed', what: 'Risk owner', was: null, now: 'owner (User)' },
    ]);
    const property = (mode: 'merge' | 'replace'): Mapping => ({ ...DEMO_MAPPING, targets: [{ column: 'notes', target: { kind: 'property', propertyKey: 'k', mode }, transform: { type: 'text' } }] });
    expect(diffMappings(property('merge'), property('replace'), names)).toMatchObject([{ change: 'changed', was: 'k (issue property): notes (Text)' }]);
  });
});
