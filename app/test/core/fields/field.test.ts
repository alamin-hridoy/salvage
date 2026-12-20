import { describe, expect, it } from 'vitest';
import { allOptions, contextFor, fieldKind, fieldTypeName, type FieldContext } from '../../../src/core/fields/field';

const custom = (name: string) => ({ type: 'any', custom: `com.atlassian.jira.plugin.system.customfieldtypes:${name}` });

describe('fieldKind', () => {
  it.each([
    ['textfield', 'text'],
    ['textarea', 'paragraph'],
    ['float', 'number'],
    ['datepicker', 'date'],
    ['datetime', 'datetime'],
    ['select', 'option'],
    ['radiobuttons', 'option'],
    ['labels', 'labels'],
    ['userpicker', 'user'],
    ['url', 'url'],
    ['cascadingselect', null],
    ['multiselect', null],
    ['constructor', null],
  ])('custom %s → %s', (name, kind) => {
    expect(fieldKind(custom(name))).toBe(kind);
  });

  it('knows a few system fields and refuses the rest', () => {
    expect(fieldKind({ type: 'string', system: 'summary' })).toBe('text');
    expect(fieldKind({ type: 'string', system: 'description' })).toBe('paragraph');
    expect(fieldKind({ type: 'status', system: 'status' })).toBeNull();
    expect(fieldKind({ type: 'any', custom: 'com.pyxis.greenhopper.jira:gh-sprint' })).toBeNull();
    expect(fieldKind(undefined)).toBeNull();
  });

  it('refuses a field that belongs to one team-managed project', () => {
    expect(fieldKind(custom('select'), true)).toBeNull();
  });

  it('names types for people', () => {
    expect(fieldTypeName(custom('cascadingselect'))).toBe('cascadingselect');
    expect(fieldTypeName({ system: 'status' })).toBe('status');
    expect(fieldTypeName({ type: 'string' })).toBe('string');
    expect(fieldTypeName(undefined)).toBe('unknown');
  });
});

describe('contextFor', () => {
  const ctx = (id: string, patch: Partial<FieldContext>): FieldContext => ({
    id,
    global: false,
    projectIds: [],
    anyIssueType: true,
    issueTypeIds: [],
    options: [],
    ...patch,
  });
  const global = ctx('g', { global: true });
  const acmeBugs = ctx('b', { projectIds: ['1'], anyIssueType: false, issueTypeIds: ['bug'] });
  const acmeTasks = ctx('t', { projectIds: ['1'], anyIssueType: false, issueTypeIds: ['task'] });

  it('prefers contexts that name the project, by issue type', () => {
    const contexts = [global, acmeBugs, acmeTasks];
    expect(contextFor(contexts, '1', 'task')?.id).toBe('t');
    expect(contextFor(contexts, '2', 'task')?.id).toBe('g');
    expect(contextFor([acmeBugs, acmeTasks], '1', 'epic')).toBeNull();
    expect(contextFor([acmeBugs], '2', 'bug')).toBeNull();
  });

  it('lists each option once', () => {
    const low = { id: '1', value: 'Low', disabled: false };
    expect(allOptions([ctx('a', { options: [low] }), ctx('b', { options: [low, { id: '2', value: 'High', disabled: true }] })])).toHaveLength(2);
  });
});
