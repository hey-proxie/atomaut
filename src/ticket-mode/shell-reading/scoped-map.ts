/**
 * A map read in nested scopes (HEY-482): what is set inside one is undone on leaving it. Entering costs nothing and leaving only what was set, so reading a command stays in proportion to its length.
 *
 * @module
 */

import type { Restore } from "./scoped-map.types.ts";

export class ScopedMap<K, V> {
  private readonly values = new Map<K, V>();
  private readonly undo: Restore[][] = [];

  has(key: K): boolean {
    return this.values.has(key);
  }

  get(key: K): V | undefined {
    return this.values.get(key);
  }

  set(key: K, value: V): void {
    const restore = this.restorationOf(key);
    this.undo.at(-1)?.push(restore);
    this.values.set(key, value);
  }

  enter(): void {
    this.undo.push([]);
  }

  leave(): void {
    const restores = this.undo.pop() ?? [];
    for (const restore of restores.toReversed()) restore();
  }

  private restorationOf(key: K): Restore {
    const before = this.values.get(key);
    return this.values.has(key) ? () => void this.values.set(key, before as V) : () => void this.values.delete(key);
  }
}
