// @ts-check
/** Steps over the graph of waits that both the search and the words take. */
import type { Edge, Verdict } from "../detect.types.ts";

export const byKey = (a: string, b: string): number => a.localeCompare(b, "en", { numeric: true });

/**
 * The waits out of `verdict`'s ticket.
 * @param verdict where a ticket stands
 */
export const nextOf = (verdict: Verdict | undefined): readonly Edge[] => (verdict?.kind === "follow" ? verdict.next : []);

/**
 * Put `value` under `key` unless the key has one: what a walk that visits each ticket once adds by.
 * @param visited what was reached, in the order it was
 * @param key the ticket
 * @param value how it was reached
 */
export function addUnseen<T>(visited: Map<string, T>, key: string, value: T): void {
  if (!visited.has(key)) visited.set(key, value);
}
