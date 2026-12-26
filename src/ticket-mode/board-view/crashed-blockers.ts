// @ts-check
/**
 * Kept apart from `pull-status-and-notes.ts`, whose public API is at its limit. Like the rest of `board-view/`, it is sent to the browser.
 */
import { recentRestarts, restartFreeAt } from "../outside-calls/crash-retry.ts";
import { retryTime } from "../queue/start-reads.ts";
import type { ViewBlocker, ViewEntry } from "./view-types-and-filters.ts";
import { isStoppedFor, doesNeverFinish } from "./waits-on.ts";

/**
 * A parked run: a finished one that kept its herdr workspace, so a person can still answer its agent there. It holds no slot.
 * @param entry the run to judge
 */
export const isParked = (entry: ViewEntry): boolean => entry.phase === "finished" && entry.workspace !== undefined;

/**
 * Whether a run is at work or waits on a question: it has not finished, or it has and its workspace is still held ({@link isParked}).
 * @param run the run to judge
 */
const isAtWork = (run: Omit<ViewEntry, "talkFrom">): boolean => run.phase !== "finished" || isParked(run);

/**
 * Whether `blocker` holds `entry` because its run crashed. A blocker the worker stopped for is said in its own words, and one that will never finish (canceled, a duplicate) holds nothing, whatever their last run did. PURE.
 * @param entry the ticket that waits
 * @param blocker the ticket it waits on
 * @param entries every run on the board
 */
export const isCrashedBlocker = (entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean =>
  !isStoppedFor(entry, blocker) && !doesNeverFinish(blocker.state) && crashedRunOf(blocker.key, entries) !== null;

/**
 * The finished, crashed run of ticket `key`, or null when it has none or a run of the ticket is at work ({@link liveRunOf} takes precedence: its card keeps its own wording). PURE.
 * @param key the ticket's key
 * @param entries every run on the board
 */
export function crashedRunOf(key: string, entries: readonly ViewEntry[]): ViewEntry | null {
  if (liveRunOf(key, entries) !== null) return null;
  return entries.find((entry) => entry.ticket.key === key && entry.phase === "finished" && entry.outcome?.kind === "crashed") ?? null;
}

/**
 * The run of a blocker's ticket that is still at work, or null: one queued, starting or running (planning, working, in a review round or waiting on a question), or finished but parked on a question,
 * whose workspace is still held ({@link isParked}). More of that ticket's work may come from it, whatever its pull requests did so far. A talk session is a person talking to a finished run, not more work on the
 * ticket, so it is judged by the run it resumed (`talkFrom`). PURE.
 * @param key the blocker's ticket key
 * @param entries every run on the board
 */
export function liveRunOf(key: string, entries: readonly ViewEntry[]): Omit<ViewEntry, "talkFrom"> | null {
  const ofTicket = entries.filter((other) => other.ticket.key === key);
  for (const entry of ofTicket) {
    const judged = entry.talk === true ? entry.talkFrom : entry;
    if (judged !== undefined && isAtWork(judged)) return judged;
  }
  return null;
}

/**
 * How a card of a ticket blocked on a crashed run says the wait. A blocked card says the run crashed, rather than reading as an ordinary wait. PURE.
 * @param key the key of the crashed run's ticket
 */
export const crashedWait = (key: string): string => `Waits on ${key}, which crashed`;

/**
 * The keys joined as a sentence: `A`, `A and B`, `A, B and C`.
 * @param keys the keys to join, in order
 */
const joined = (keys: readonly string[]): string => (keys.length < 2 ? keys.join("") : `${keys.slice(0, -1).join(", ")} and ${keys.at(-1)}`);

/**
 * The line on a crashed run's own card when queued tickets wait on it (`waiting`, their keys, which the caller reads from `waitsOn`), such as `A11-232 waits on A11-231, which crashed; the board starts it again once its network calls
 * succeed, not before 12:30Z`, or null when none does: a crashed run nothing waits on has no line. `now` is the viewer's clock, which tells whether the day's bound is used. PURE.
 * @param entry the crashed run
 * @param waiting the keys of the queued tickets that wait on it
 * @param now the viewer's clock in milliseconds, when one is given
 */
export function crashedHoldsNote(entry: ViewEntry, waiting: readonly string[], now?: number): string | null {
  if (waiting.length === 0) return null;
  return `${joined(waiting)} ${waiting.length === 1 ? "waits" : "wait"} on ${entry.ticket.key}, which crashed; ${nextStep(entry, now)}`;
}

/**
 * What the board does next about a crashed run, as the second clause of its note says it. A run with no mark is one a person retries. PURE.
 * @param given the crashed run
 * @param given.crashRetry the run's retry mark, when the board set one
 * @param now the viewer's clock in milliseconds, or undefined when none is given
 */
function nextStep({ crashRetry }: ViewEntry, now: number | undefined): string {
  if (crashRetry?.retryAt !== undefined) return `the board starts it again at ${retryTime(crashRetry.retryAt)}`;
  const notBefore = crashRetry?.recovery?.notBefore;
  if (notBefore === undefined) return "a person retries it";
  const at = now ?? notBefore;
  const freeAt = restartFreeAt(crashRetry?.recovery, at);
  if (freeAt === undefined) return `the board starts it again once its network calls succeed, not before ${retryTime(notBefore)}`;
  const restarts = recentRestarts(crashRetry?.recovery, at).length;
  return `the board has restarted it ${restarts} times today and starts it again after ${retryTime(Math.max(notBefore, freeAt))}`;
}
