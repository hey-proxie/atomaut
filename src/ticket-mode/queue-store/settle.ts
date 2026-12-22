/**
 * module: what changed between the queue held and the next one (HEY-274) -- the parts equal in content keep the reference they had, so "did anything change" is a comparison of references -- PURE
 *
 * NOTHING IS STRINGIFIED. A transition builds a new queue and new entries whether or not it changed them, and most of what it carries over is the very object the queue held: the comparison stops at an identical reference, so it walks only
 * what the transition rebuilt. A field that is `undefined` equals one that is absent, as the two are the same once saved.
 */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** An object whose fields are read by name. */
type Fields = Readonly<Record<string, unknown>>;

/** What a queue keeps by ticket key: each ticket's run log, or its CI record. */
type ByTicket<T> = Readonly<Record<string, T>>;

/**
 * `next`, with every part that says what `current` says replaced by `current`'s own: each entry, each ticket's run log and CI record, and each other field. `current` itself when nothing differs. PURE.
 *
 * @param current the queue held now
 * @param next the queue a transition made from it
 */
export function settleQueue(current: Queue, next: Queue): Queue {
  if (current === next) return current;
  const parts: Fields = { ...next, entries: settledEntries(current.entries, next.entries), runLog: settledRecords(current.runLog, next.runLog), ciSpend: settledRecords(current.ciSpend, next.ciSpend) };
  const held: Fields = current;
  const present = Object.keys(parts).filter((name) => parts[name] !== undefined);
  const settled = Object.fromEntries(present.map((name) => [name, keptIfSame(held[name], parts[name])])) as Queue;
  return changedFields(current, settled).length === 0 ? current : settled;
}

/** The entries of `next`, each the one `current` holds for its ticket when the two say the same, and `current` itself when they all do, in the same order. PURE. */
function settledEntries(current: readonly Entry[], next: readonly Entry[]): readonly Entry[] {
  if (current === next) return current;
  const held = new Map(current.map((entry) => [entry.ticket.key, entry]));
  const settled = next.map((entry) => keptIfSame(held.get(entry.ticket.key) ?? entry, entry));
  return keptIfSame(current, settled);
}

/** The records of `next`, each the one `current` holds for its ticket when the two say the same, and `current` itself when they all do. PURE. */
function settledRecords<T>(current: ByTicket<T> | undefined, next: ByTicket<T> | undefined): ByTicket<T> | undefined {
  if (current === undefined || next === undefined || current === next) return next;
  const settled = Object.fromEntries(Object.entries(next).map(([key, record]) => [key, keptIfSame(current[key] ?? record, record)]));
  return keptIfSame(current, settled);
}

/** `next`, or `current` when the two say the same. PURE. */
const keptIfSame = <T>(current: T, next: T): T => (sameContent(current, next) ? current : next);

/** Whether the JSON values `left` and `right` say the same: lists in the same order, objects field by field in any order, an `undefined` field as an absent one. PURE. */
function sameContent(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((item, at) => sameContent(item, right[at]));
  return isFields(left) && isFields(right) && changedFields(left, right).length === 0;
}

const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);

/** The names of the fields that differ in content between `before` and `after`. PURE. */
export function changedFields(before: object, after: object): string[] {
  const [was, is] = [before as Fields, after as Fields];
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((name) => !sameContent(was[name], is[name]));
}
