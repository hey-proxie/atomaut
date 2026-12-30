/** The order a parent's open sub-issues are queued in. */
import type { Blocker } from "../../../plugins/contracts/tracker-records.types.ts";
import type { ChildOrder } from "../queue-entries-and-outcomes.types.ts";

/**
 * The order to queue a parent's open sub-issues in. PURE.
 *
 * BLOCKING ORDER WHERE THE TRACKER GIVES ONE. `blockers` is the tracker's "blocked by" for each child, as `TicketSource.blockers` reads it, or
 * null for a source that cannot say. A child blocked by a sibling goes after that sibling; a blocker that is not one of the siblings orders
 * nothing here, because the queue holds a run back on it anyway (`board-view.ts`'s `waitsOn`). Among children free to go, identifier order
 * decides, so the same relations always give the same order. Where the tracker gives no order at all, or its relations go round in a cycle,
 * the rest go in identifier order and the note says so, so the person is never told an order is the tracker's when it is not.
 * @param children the parent's open sub-issues, by key
 * @param blockers each child's blockers, or null when the tracker cannot say
 */
export function childOrder(children: readonly string[], blockers: ReadonlyMap<string, readonly Pick<Blocker, "key">[]> | null): ChildOrder {
  const keys = [...new Set(children)].toSorted(byIdentifier);
  if (blockers === null) return { keys, note: "the tracker gives no blocking order, so they are queued in identifier order" };
  const siblings = new Set(keys);
  const waitsFor = new Map(keys.map((key) => [key, new Set((blockers.get(key) ?? []).map(({ key: blocker }) => blocker).filter((b) => siblings.has(b) && b !== key))]));
  return orderFreeFirst(keys, waitsFor);
}

function orderFreeFirst(keys: readonly string[], waitsFor: ReadonlyMap<string, ReadonlySet<string>>): ChildOrder {
  const ordered: string[] = [];
  const left = new Set(keys);
  while (left.size > 0) {
    if (!moveFreeKey(ordered, left, waitsFor)) return cycleOrder(ordered, [...left]);
  }
  return { keys: ordered, note: null };
}

function moveFreeKey(ordered: string[], left: Set<string>, waitsFor: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  const free = waitsFor.entries().find(([key, blockers]) => left.has(key) && [...blockers].every((blocker) => !left.has(blocker)));
  if (free === undefined) return false;
  const [key] = free;
  ordered.push(key);
  left.delete(key);
  return true;
}

function cycleOrder(ordered: readonly string[], rest: readonly string[]): ChildOrder {
  return { keys: [...ordered, ...rest], note: `the blocking relations among ${rest.join(", ")} go round in a cycle, so those are queued in identifier order` };
}

/**
 * Two tracker keys in identifier order: by team, then by number as a number, so `A11-9` comes before `A11-10`. PURE.
 * @param left the first key
 * @param right the second key
 */
export function byIdentifier(left: string, right: string): number {
  const [, teamLeft = left, numberLeft = "0"] = /^(.*)-(\d+)$/.exec(left) ?? [];
  const [, teamRight = right, numberRight = "0"] = /^(.*)-(\d+)$/.exec(right) ?? [];
  return teamLeft.localeCompare(teamRight) || Number(numberLeft) - Number(numberRight) || left.localeCompare(right);
}
