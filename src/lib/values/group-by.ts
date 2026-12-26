// @ts-check
import type { KeyOf } from "./group-by.types.ts";
/** `Map.groupBy` for the typecheck's library (HEY-143), which is older than the method. PURE. */

/** `items` by the key `keyOf` gives each, in the order they came. PURE. */
export function groupBy<T, K>(items: readonly T[], keyOf: KeyOf<T, K>): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}
