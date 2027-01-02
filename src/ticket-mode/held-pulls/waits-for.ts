// @ts-check
/**
 * module: what each held pull request waits for, in the words the label's comment, the board's record and `check_in` share (HEY-679) -- PURE
 */
import type { Hold } from "../merge-holds/decide.types.ts";
import { wordsOf } from "../merge-holds/person.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RoundCause } from "../queue/run-log.types.ts";
import type { WaitFacts, Waits } from "./index.types.ts";

const NOTHING_TO_DO = "The board lifts the hold itself: nothing to do here.";

/** What a round answers, by what queued it. */
const CAUSE_WORDS: Readonly<Partial<Record<RoundCause, string>>> = { checks: "red checks", conflict: "a conflict", approved: "a person's approval", asked: "a request", decisions: "a Decision", "wait-ended": "the end of its wait" };

/**
 * What a round queued for `cause` answers, in words: review feedback and everything it covers is told apart by what the pull request reads. PURE.
 * @param cause what queued the round, or null when nothing says
 * @param head what the board last read of the pull request
 */
export function causeWords(cause: RoundCause | null, head: WaitFacts["head"]): string {
  const named = cause === null ? undefined : CAUSE_WORDS[cause];
  if (named !== undefined) return named;
  if (head?.review === "changes-requested") return "changes requested";
  return (head?.red?.length ?? 0) > 0 ? "red checks" : "feedback on the pull request";
}

/** The clock time of `at` (ms), in UTC. PURE. */
export const clockOf = (at: number): string => `${new Date(at).toISOString().slice(11, 16)}Z`;

const SUFFIXES = new Map([[1, "st"], [2, "nd"], [3, "rd"]]);

/** `place` as a place in line: 1st, 2nd, 11th. PURE. */
const ordinal = (place: number): string => `${place}${(place % 100 >= 11 && place % 100 <= 13 ? undefined : SUFFIXES.get(place % 10)) ?? "th"}`;

/**
 * What the held pull request of `facts` waits for: the first that applies of a person, its worker, a place, room on the host, a round that is not queued, its checks and its review. PURE.
 * @param facts what the board knows of the pull request, its hold and its run
 */
export function waitsFor(facts: WaitFacts): Waits {
  return personWait(facts.hold) ?? queueRemovalWait(facts) ?? runWait(facts) ?? owedWait(facts) ?? headWait(facts)
    ?? { line: "the board cannot say what this waits for", action: "Read the run's card on the board.", unknown: true };
}

/** The wait on a person, or on a hold somebody asked for, of `hold`. PURE. */
function personWait(hold: Hold | undefined): Waits | null {
  if (hold === undefined) return null;
  const { byHand, person, onPurpose, ask } = hold;
  const action = (byHand !== undefined && "Arm it again with `arm` to release it.")
    || (person !== undefined && "Lift your hold (take the label off, or mark it ready) to release it.")
    || (onPurpose !== undefined && "`release_pr` ends it.")
    || (ask !== undefined && "Answer the run's ask to release it.");
  const line = action === false ? null : wordsOf({ ...hold, review: undefined });
  return line === null || action === false ? null : { line, action };
}

/** The wait for a push after the merge queue removed the pull request three times at `queueHead`. PURE. */
function queueRemovalWait({ queueHead }: WaitFacts): Waits | null {
  return queueHead === undefined ? null : { line: `waits for a push: the merge queue removed it three times at ${queueHead.slice(0, 7)}`, action: "Push a fix: the board takes the label off then." };
}

/** The wait on the run `entry` at work or queued: its worker on `cause`, the host's room, or a `place` in line, unless the queue `isPaused` or something is still `unread`. PURE. */
function runWait({ entry, cause, place, isPaused, unread }: WaitFacts): Waits | null {
  if (entry === undefined || entry.phase === "finished") return null;
  if (entry.phase !== "queued") return { line: `its worker is at work on ${cause}${sinceWords(entry)}`, action: NOTHING_TO_DO };
  if (entry.fitWait !== undefined) return { line: "waits for room on the host for its round", detail: `: ${entry.fitWait.wait}`, action: NOTHING_TO_DO };
  const queued = `queued ${clockOf(entry.queuedAt)}`;
  if (place !== undefined) return { line: `waits for a free place for its round (${cause}), ${queued}`, detail: `: ${ordinal(place)} in line`, action: NOTHING_TO_DO };
  const why = isPaused ? "the queue is paused" : unread ?? "something on its card holds it back";
  return { line: `waits for its round (${cause}) to start, ${queued}: ${why}`, action: isPaused ? "Resume the queue to start it." : "Read the run's card on the board." };
}

const sinceWords = ({ startedAt }: Entry): string => (startedAt === undefined ? "" : `, since ${clockOf(startedAt)}`);

/** The wait on a round that is not queued (`owed`), said with why. PURE. */
function owedWait({ owed }: WaitFacts): Waits | null {
  if (owed?.state !== "none") return null;
  const line = `waits for a round that is not queued: ${owed.why}`;
  return owed.unread === true ? { line, action: NOTHING_TO_DO, unsettled: true } : { line, action: "Read the run's card on the board." };
}

/** The wait on the checks or the review of the head that a review's `hold` or the last read (`head`) names, else null. PURE. */
function headWait({ hold, head }: WaitFacts): Waits | null {
  const sha = (hold?.review?.head ?? head?.head)?.slice(0, 7);
  if (sha === undefined) return null;
  if (isChecking(head)) return { line: `waits for its checks at ${sha}`, action: NOTHING_TO_DO };
  const isReviewed = head?.review === "approved" && hold?.review === undefined;
  return isReviewed ? null : { line: `waits for a review of ${sha}`, action: NOTHING_TO_DO };
}

/** Whether checks of `head` are running or red. PURE. */
const isChecking = (head: WaitFacts["head"]): boolean => (head?.pending?.length ?? 0) > 0 || (head?.red?.length ?? 0) > 0;
