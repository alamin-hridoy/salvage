import { createHash } from 'node:crypto';
import { canonicalJson } from './json';

/** Server side only: the Custom UI bundle must not import this file (`node:crypto`). */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 03-DATA-MODEL: the mapping hash is the sha256 of its canonical JSON. */
export function mappingHash(mapping: unknown): string {
  return sha256Hex(canonicalJson(mapping));
}
