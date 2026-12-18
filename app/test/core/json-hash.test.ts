import { describe, expect, it } from 'vitest';
import { mappingHash } from '../../src/core/hash';
import { canonicalJson, jsonEqual } from '../../src/core/json';
import { DEMO_MAPPING } from '../helpers/demo-site';

const shuffled = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(shuffled);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, shuffled(v)]));
};

describe('canonicalJson', () => {
  it('sorts keys, keeps array order and drops undefined', () => {
    expect(canonicalJson({ b: [2, 1, undefined], a: { d: null, c: 'x' }, z: undefined })).toBe('{"a":{"c":"x","d":null},"b":[2,1,null]}');
    expect(jsonEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(jsonEqual([1, 2], [2, 1])).toBe(false);
  });
});

describe('mappingHash', () => {
  it('is a sha256 that ignores key order and changes with content', () => {
    const hash = mappingHash(DEMO_MAPPING);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(mappingHash(shuffled(DEMO_MAPPING))).toBe(hash);
    expect(mappingHash({ ...DEMO_MAPPING, emptyCell: 'clear' })).not.toBe(hash);
  });
});
