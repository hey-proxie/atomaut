// @ts-check
/**
 * module: the fix round of an open pull request starts before new work (HEY-450) -- PURE
 *
 * A round on a pull request that waits holds its reviewer, conflicts with what merges meanwhile and blocks the tickets that wait on its files. So the start order puts it before every new ticket that is not urgent (`start-order/order.ts`), and
 * once it is found not to fit the host, no new work is started past it (`queue-store/passed-over.ts`), so the memory that live runs give back stays free until it fits.
 *
 * It imports only what is itself sent to the browser ({@link openPulls}, {@link isStepPaused}) and types, because `ui/` bundles it with the card's wait note.
 */
import { isStepPaused } from "../steps/step-stack.ts";
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";
import type { PrioritisedTicket } from "./open-pull-rounds.types.ts";

/** The tracker's number for an urgent ticket. */
const URGENT = 1;

/** Whether `entry` is a queued run on an open pull request: a round (red checks, changes requested, a conflict, a decision to apply, or one stopped at work) or a talk session. A next plan step is new work. PURE. */
export const isOnOpenPull = (entry: ViewEntry): boolean => entry.phase === "queued" && entry.review !== undefined && entry.plan === undefined && openPulls(entry).length > 0;

/** Whether `entry` is a queued round on an open pull request: {@link isOnOpenPull}, without the talk sessions a person waits at. PURE. */
export const isOpenPullRound = (entry: ViewEntry): boolean => entry.talk !== true && isOnOpenPull(entry);

/** Whether the room kept for a round holds the queued `entry` back: new work that is neither urgent nor a talk session. PURE. */
export const isHeldForRounds = (entry: ViewEntry): boolean => entry.talk !== true && (entry.ticket as PrioritisedTicket).priority !== URGENT && !isOnOpenPull(entry);

/** The round of `entries` that did not fit the host and so holds the queued `entry` back, or null, as it is for a run that something of its own holds. PURE. */
export function roundKeptFor(entry: ViewEntry, entries: readonly ViewEntry[]): ViewEntry | null {
  if (entry.phase !== "queued" || hasOwnHold(entry) || !isRunHeldForRounds(runMembers(entry, entries))) return null;
  return entries.find((each) => isOpenPullRound(each) && each.fitWait !== undefined) ?? null;
}

/** Whether the room kept for a round holds back the run of the queued `members` that can start: a batch is one run, so one urgent ticket or talk session in it lets all of it start. PURE. */
export const isRunHeldForRounds = (members: readonly ViewEntry[]): boolean => members.every(isHeldForRounds);

/** The queued entries of `entries` that start with `entry` and that nothing of their own holds: the members of its batch, else itself. PURE. */
const runMembers = (entry: ViewEntry, entries: readonly ViewEntry[]): readonly ViewEntry[] =>
  (entry.batch === undefined ? [entry] : entries.filter((each) => each.batch === entry.batch && each.phase === "queued" && !hasOwnHold(each)));

/** Whether something of its own holds the queued `entry`, which its card says in place of a round: a session, an unread plan or blockers, its CI spend, its repository or a paused step. PURE. */
const hasOwnHold = (entry: ViewEntry): boolean => [entry.sessionWait, entry.pathsFailure, entry.blockersFailure, entry.repoHold].some((hold) => hold !== undefined)
  || (entry.ciHold !== undefined && entry.ciHold.released !== true) || (entry.talk !== true && isStepPaused(entry));
