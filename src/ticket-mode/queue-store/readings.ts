/**
 * module: which changes to the queue may wait to be saved (HEY-274) -- PURE
 *
 * A CHANGE IS SAVED AT ONCE UNLESS IT IS ON THESE LISTS. They name what the board only read from elsewhere, the tracker, the code host or a worktree, and reads again after a restart, so losing the last 2 seconds of it loses nothing. A field
 * that is added later is saved at once until someone puts it here.
 *
 * A READING THAT HOLDS WHEN THE BOARD FIRST SAW SOMETHING IS NOT HERE, since no later read gives that back: `pullStates` (a pull request once read open is a blocker, `blocker-cleared.ts`), `pullHeads` (`blockedSince`) and a CI record's
 * `historyReadAt`.
 */
import type { TicketCi } from "../ci-spend/store.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { MayWait } from "./readings.types.ts";
import { changedFields } from "./settle.ts";

const ENTRY_READINGS: ReadonlySet<string> = new Set<keyof Entry>(["ticket", "trackerState", "pullFiles", "committedFiles", "regionPaths", "blockers", "blockersReadAt", "projectRepo", "hasNoProjectRepo"]);

const CI_READINGS: ReadonlySet<string> = new Set<keyof TicketCi>(["runs", "readAt", "advisory"]);

/** For each field of the queue that may wait at all, what decides whether its change may. */
const MAY_WAIT: Readonly<Partial<Record<keyof Queue, MayWait>>> = {
  ciBudget: () => true,
  ciSpend: (before, after) => isCiMayWait(before.ciSpend ?? {}, after.ciSpend ?? {}),
  entries: (before, after) => isEntriesMayWait(before.entries, after.entries),
};

/**
 * Whether the change from `before` to `after` is made of readings alone, so that saving it may wait. PURE.
 *
 * @param before the queue as it was
 * @param after the queue as `settleQueue` left it, whose unchanged parts are `before`'s own
 */
export const isOnlyReadings = (before: Queue, after: Queue): boolean =>
  changedFields(before, after).every((name) => MAY_WAIT[name as keyof Queue]?.(before, after) === true);

/** Whether the CI records of `before` and `after` differ in readings alone. A record that appears or goes counts with every field it holds. PURE. */
function isCiMayWait(before: NonNullable<Queue["ciSpend"]>, after: NonNullable<Queue["ciSpend"]>): boolean {
  return changedFields(before, after).every((key) => isDifferingOnlyIn(CI_READINGS, before[key] ?? {}, after[key] ?? {}));
}

/** Whether the entries of `before` and `after` are the same tickets in the same order, and differ in readings alone. PURE. */
const isEntriesMayWait = (before: readonly Entry[], after: readonly Entry[]): boolean =>
  before.length === after.length && after.every((entry, at) => entry.ticket.key === before[at].ticket.key && isDifferingOnlyIn(ENTRY_READINGS, before[at], entry));

/** Whether every field that differs between `before` and `after` is one of `readings`. PURE. */
const isDifferingOnlyIn = (readings: ReadonlySet<string>, before: object, after: object): boolean =>
  before === after || changedFields(before, after).every((field) => readings.has(field));
