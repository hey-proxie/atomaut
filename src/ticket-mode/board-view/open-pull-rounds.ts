// @ts-check
/**
 * module: the fix round of an open pull request starts before new work (HEY-450) -- PURE
 *
 * A round on a pull request that waits holds its reviewer, conflicts with what merges meanwhile and blocks the tickets that wait on its files. So the start order puts it before every new ticket that is not urgent (`start-order/order.ts`), and
 * once it is found not to fit the host, no new work is started past it (`queue-store/queue.ts`), so the memory that live runs give back stays free until it fits.
 *
 * It imports {@link openPulls} and types only, because `ui/` bundles it with the card's wait note.
 */
import type { PrioritisedTicket } from "./open-pull-rounds.types.ts";
import { openPulls, type ViewEntry } from "./view-types-and-filters.ts";

/** The tracker's number for an urgent ticket. */
const URGENT = 1;

/** Whether `entry` is a queued run on an open pull request: a round (red checks, changes requested, a conflict, a decision to apply, or one stopped at work) or a talk session. A next plan step is new work. PURE. */
export const isOnOpenPull = (entry: ViewEntry): boolean => entry.phase === "queued" && entry.review !== undefined && entry.plan === undefined && openPulls(entry).length > 0;

/** Whether `entry` is a queued round on an open pull request: {@link isOnOpenPull}, without the talk sessions a person waits at. PURE. */
export const isOpenPullRound = (entry: ViewEntry): boolean => entry.talk !== true && isOnOpenPull(entry);

/** Whether the room kept for a round holds the queued `entry` back: new work that is neither urgent nor a talk session. PURE. */
export const isHeldForRounds = (entry: ViewEntry): boolean => entry.talk !== true && (entry.ticket as PrioritisedTicket).priority !== URGENT && !isOnOpenPull(entry);

/** The round of `entries` that did not fit the host and so holds the queued `entry` back, or null. PURE. */
export function roundKeptFor(entry: ViewEntry, entries: readonly ViewEntry[]): ViewEntry | null {
  if (entry.phase !== "queued" || !isHeldForRounds(entry)) return null;
  return entries.find((each) => isOpenPullRound(each) && each.fitWait !== undefined) ?? null;
}
