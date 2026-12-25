/**
 * The fake tracker's upkeep (contract 1.11, A11-535): the count of the tickets not archived, the closed tickets a time reads, the archive of one, and the controls a test sets of them.
 */
import { type ActiveCount } from "../contracts/tracker.ts";
import type { TicketSource } from "../contracts/tracker.types.ts";
import { EPOCH, heldOf, isOpen, type FakeRelation, type Held, type Tickets } from "./tracker-held.ts";

/** What a test sets and reads of the fake's contract 1.11 upkeep (A11-535). */
export type FakeUpkeepControls = Readonly<{
  /** Close the ticket `key` in `statusType` (completed or canceled) at `at` (ms), as the tracker would have recorded it. */
  closeAt: (key: string, statusType: "completed" | "canceled", at: number) => void;
  /** Whether `archive` archived the ticket `key`. */
  isArchived: (key: string) => boolean;
  /** Set the plan's `limit` that `activeTicketCount` answers: null, the default, for a plan with none. */
  setLimit: (limit: number | null) => void;
}>;

/** The upkeep's controls over `held`, with the plan's limit kept in `plan`. */
export function upkeepControlsOf(held: Tickets, plan: { limit: number | null }): FakeUpkeepControls {
  return {
    closeAt: (key, statusType, at) => Object.assign(heldOf(held, key), closedAs(heldOf(held, key), statusType, at)),
    isArchived: (key) => heldOf(held, key).archived === true,
    setLimit: (limit) => Object.assign(plan, { limit }),
  };
}

/** The fields of `entry` once closed in `statusType` at `at`. PURE. */
const closedAs = (entry: Held, statusType: "completed" | "canceled", at: number): Partial<Held> => ({
  ticket: { ...entry.ticket, status: statusType === "completed" ? "Done" : "Canceled", statusType }, statusType, closedAt: at,
});

/**
 * Contract 1.11's upkeep over `held`: the count of the tickets not archived against `plan`'s limit, the closed tickets not archived that closed before a time, each with its open sub-issues read from the tickets' `parent`
 * and its open related tickets from `relations` and the blockers, and the archive of one. A ticket closed other than by `closeAt` closed at the fake's epoch.
 */
export function upkeepOf(held: Tickets, plan: Readonly<{ limit: number | null }>, relations: readonly FakeRelation[]): Pick<TicketSource, "activeTicketCount" | "closedTickets" | "archive"> {
  const kept = (): Held[] => [...held.values()].filter(({ archived }) => archived !== true);
  return {
    activeTicketCount: async (): Promise<ActiveCount> => ({ active: kept().length, limit: plan.limit }),
    closedTickets: async (closedBefore) => kept().filter((entry) => !isOpen(entry)).map((entry) => closedOf(entry, kept(), relations)).filter(({ closedAt }) => closedAt < closedBefore),
    archive: async (key) => { Object.assign(heldOf(held, key), { archived: true }); },
  };
}

/** The contract's closed ticket of `entry`, with its sub-issues and related tickets counted among `kept`, by `relations`. */
const closedOf = (entry: Held, kept: readonly Held[], relations: readonly FakeRelation[]) => ({ key: entry.ticket.key, closedAt: entry.closedAt ?? Date.parse(EPOCH), openChildren: kept.filter((child) => child.ticket.parent === entry.ticket.key && isOpen(child)).length, canceled: entry.statusType === "canceled", openRelated: openRelatedTo(entry, kept, relations) });

/** How many of the open tickets of `kept` are related to `entry`, by a relation of `relations` or as a blocker, in either direction. */
function openRelatedTo(entry: Held, kept: readonly Held[], relations: readonly FakeRelation[]): number {
  const { ticket: { key }, blockedBy } = entry;
  const linked = relations.flatMap((relation) => (relation.key === key ? [relation.other] : relation.other === key ? [relation.key] : []));
  const others = new Set([...linked, ...blockedBy]);
  return kept.filter((other) => isOpen(other) && (others.has(other.ticket.key) || other.blockedBy.includes(key))).length;
}
