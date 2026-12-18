import { isJsonObject, type Json } from '../json';
import type { PropertyTarget } from '../mapping/schema';

export function getPath(root: Json | undefined, path: string): Json | undefined {
  let node: Json | undefined = root;
  for (const part of path.split('.')) {
    if (!isJsonObject(node) || !Object.hasOwn(node, part)) return undefined;
    node = node[part];
  }
  return node;
}

/**
 * Whether this target owns only one path of the property. With `merge` (the default) and a path, the
 * rest of the property stays as it is; otherwise the target writes the whole property value.
 */
export function writesPathOnly(target: PropertyTarget): target is PropertyTarget & { path: string } {
  return target.path !== undefined && target.mode !== 'replace';
}

function nest(path: string, value: Json): Json {
  return path.split('.').reduceRight<Json>((inner, part) => ({ [part]: inner }), value);
}

/** The part of the property this target reads, compares and restores. */
export function propertyBefore(target: PropertyTarget, current: Json | undefined): Json | undefined {
  return writesPathOnly(target) ? getPath(current, target.path) : current;
}

/** The value that same part should have afterwards; undefined removes it. */
export function propertyAfter(target: PropertyTarget, current: Json | undefined, value: Json | undefined): Json | undefined {
  if (value === undefined || writesPathOnly(target)) return value;
  if (target.path !== undefined) return nest(target.path, value);
  return target.mode !== 'replace' && isJsonObject(current) && isJsonObject(value) ? { ...current, ...value } : value;
}
