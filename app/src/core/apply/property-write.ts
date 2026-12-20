import { isJsonObject, type Json } from '../json';
import type { PropertyTarget } from '../mapping/schema';
import { writesPathOnly } from '../plan/property';

export interface PropertyChange {
  target: PropertyTarget;
  /** Undefined removes the path, or the whole property. */
  value: Json | undefined;
}

/** True when something that isn't an object sits on the way to `path`, so writing there would destroy it. */
export function pathBlocked(root: Json | undefined, path: string): boolean {
  let node = root;
  for (const part of path.split('.')) {
    if (node === undefined) return false;
    if (!isJsonObject(node)) return true;
    node = Object.hasOwn(node, part) ? node[part] : undefined;
  }
  return false;
}

function withPath(node: Json | undefined, parts: readonly string[], value: Json): Json {
  const [head, ...rest] = parts;
  if (head === undefined) return value;
  const object = isJsonObject(node) ? node : {};
  return { ...object, [head]: withPath(Object.hasOwn(object, head) ? object[head] : undefined, rest, value) };
}

/** Removes the path and every object that becomes empty because of it. */
function withoutPath(node: Json | undefined, parts: readonly string[]): Json | undefined {
  const [head, ...rest] = parts;
  if (head === undefined) return undefined;
  if (!isJsonObject(node) || !Object.hasOwn(node, head)) return node;
  const { [head]: child, ...others } = node;
  const kept = withoutPath(child, rest);
  const next: Record<string, Json> = kept === undefined ? others : { ...others, [head]: kept };
  return Object.keys(next).length === 0 ? undefined : next;
}

/** The whole property after all changes; undefined means "delete it". Parts nobody maps stay as they are. */
export function composeProperty(current: Json | undefined, changes: readonly PropertyChange[]): Json | undefined {
  return changes.reduce<Json | undefined>((node, { target, value }) => {
    if (!writesPathOnly(target)) return value;
    const parts = target.path.split('.');
    return value === undefined ? withoutPath(node, parts) : withPath(node, parts, value);
  }, current);
}
