import { describe, expect, it } from 'vitest';
import { locate } from '../../../src/core/locate/locator';

const map = new Map([['10001', 'ACME-1']]);

describe('locate', () => {
  it.each([
    [' 10001 ', { ok: true, issueKey: 'ACME-1' }],
    ['10031', { ok: false, code: 'NOT_IN_ID_MAP' }],
    ['', { ok: false, code: 'NOT_IN_ID_MAP' }],
  ])('dcIssueId "%s"', (cell, expected) => {
    expect(locate({ mode: 'dcIssueId', column: 'id', lookup: 'issueIdMap' }, cell, map)).toMatchObject(expected);
  });

  it.each([
    ['acme-12', { ok: true, issueKey: 'ACME-12' }],
    ['ACME', { ok: false, code: 'ISSUE_NOT_FOUND' }],
    [' ', { ok: false, code: 'ISSUE_NOT_FOUND' }],
  ])('issueKey "%s"', (cell, expected) => {
    expect(locate({ mode: 'issueKey', column: 'key' }, cell, map)).toMatchObject(expected);
  });
});
