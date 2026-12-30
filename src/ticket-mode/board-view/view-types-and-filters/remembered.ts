// @ts-check
/**
 * Sets the board's page remembers in the browser.
 */
import type { Storage } from "../view-types-and-filters.types.ts";

/** `values` with `value` added, or taken out when it was there. A new set: the old one is left as it was. */
export function toggled<T>(values: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(values);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

/**
 * A remembered set, or an empty one when there is none or the browser refuses storage.
 * @param storage the browser's storage, or null
 * @param name the key the set is saved under
 */
export function recall(storage: Storage | null, name: string): Set<string> {
  try {
    const saved = JSON.parse(storage?.getItem(name) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.map(String) : []);
  } catch {
    return new Set();
  }
}

/**
 * Remember a set; a browser that refuses storage just forgets it.
 * @param storage the browser's storage, or null
 * @param name the key the set is saved under
 * @param values the set to save
 */
export function remember(storage: Storage | null, name: string, values: ReadonlySet<string>): void {
  try {
    storage?.setItem(name, JSON.stringify([...values]));
  } catch {
    // storage refused: the view works without it
  }
}
