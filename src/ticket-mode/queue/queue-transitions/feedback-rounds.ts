/**
 * The rounds a finished run goes back on the queue for: feedback on a watched run's pull requests, a red check, a conflict with its base, and the hand-back to a person
 * once the board's own rounds are spent. It holds the record of the checks the board answered too, so a head is not answered twice.
 */
import { openPulls, type CheckHead } from "../../board-view/view-types-and-filters.ts";
import { isWatched, resumesOnConflict } from "../../board-view/pull-status-and-notes.ts";
import { capPlannerRound } from "../queue-cap.ts";
import type { RoundOptions } from "../queue-cap.types.ts";
import { MAX_FEEDBACK_ROUNDS } from "../queue-round-cap.ts";
import { conflictFields, conflictRoundFeedback, isConflictRoundLeft } from "../queue-conflict-rounds.ts";
import type { ConflictOn } from "../queue-conflict-rounds.types.ts";
import { countedFindings, spentFindingNote } from "../queue-finding-rounds.ts";
import type { Finding } from "../queue-finding-rounds.types.ts";
import { logEvent, markStateOnly, shortReason } from "../run-log.ts";
import type { RoundCause } from "../run-log.types.ts";
import { find, type Entry, type Queue, replace, reviewRound } from "../queue-entries-and-outcomes.ts";

/**
 * New feedback reached a watched run's pull requests after its last round ended (`feedback` says what), a check is red at a head the board has not answered, or
 * a pull request conflicts with its base (`feedback` names it as a conflict): the ticket goes back on the queue, at
 * the end, as a review round that answers it, resuming the same worker. `heads` is what the board has answered the red checks at, which the round records. After {@link MAX_FEEDBACK_ROUNDS} such rounds since a person last
 * approved, the next trigger goes to the cap round's deciding agent, whether or not this machine configures a planner. A run the board does not watch
 * ({@link isWatched}) is left alone. A finding the round answers that has had its rounds hands the run to a person, before the cap on all the board's rounds and its deciding agent are looked at.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param given the round: what the feedback says, the time it is made, the heads the red checks were answered at, and the round's options
 * @param given.feedback what the feedback says
 * @param given.now the time of the round
 * @param given.heads what the board has answered the red checks at, by URL
 * @param given.options the round's findings, and whether it only changes the state
 */
export function feedbackRound(queue: Queue, key: string, given: Readonly<{ feedback: string; now: number; heads?: CheckHeads; options?: RoundOptions }>): Queue {
  const { feedback, now, heads, options } = given;
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "finished" || !isWatched(entry)) return queue;
  const { findings = [], stateOnly = false } = options ?? {};
  const headed = withHeads(entry, heads);
  const spent = spentFindingNote(headed.findingRounds, findings);
  if (spent !== null) return handBack(queue, headed, { handedBack: spent, now });
  const queued = roundOrHandBack({ queue, entry: withFindings(headed, findings), feedback, now, cause: "feedback", options });
  return stateOnly ? markStateOnly(queued, key, now) : queued;
}

/**
 * `entry` with a round counted for each of `findings`, or as it is when the round answers none. PURE.
 * @param entry the run the round is counted on
 * @param findings the findings the round answers
 */
const withFindings = (entry: Entry, findings: readonly Finding[]): Entry => (findings.length === 0 ? entry : { ...entry, findingRounds: countedFindings(entry.findingRounds, findings) });

/** What the board has answered the red checks of a run's pull requests at, by URL. */
type CheckHeads = Readonly<Record<string, CheckHead>>;

/**
 * `entry` with the heads its red checks were answered at, or as it is when there are none to record. PURE.
 * @param entry the run the heads are recorded on
 * @param heads the heads the red checks were answered at, by URL
 */
const withHeads = (entry: Entry, heads: CheckHeads | undefined): Entry => (heads === undefined ? entry : { ...entry, checkHeads: heads });

/**
 * A round for `entry` that answers `feedback`, for `cause`, or, once the board has started {@link MAX_FEEDBACK_ROUNDS} of its own, the run handed to a person with the latest feedback named, which logs that it needs them
 * when the words of the hand-back are new. A round that answers only a conflict answers no review: it is not one of the board's own rounds, unless the base has not moved since the last one. At the cap such a conflict goes where any other trigger goes.
 * The rounds are bounded: the board starts at most {@link MAX_FEEDBACK_ROUNDS} uncounted ones, so a check that is red for a reason of the worker's own cannot be asked for ever. The cap is not on the escalation list: a deciding agent reads the rounds and decides, on any machine, and a person is asked only by an item of the list.
 * @param given the round: the run it is for, the queue it goes on, the feedback it answers, the time, the cause, and how it is counted
 * @param given.queue the board's queue
 * @param given.entry the run the round is for
 * @param given.feedback the feedback the round answers
 * @param given.now the time of the round
 * @param given.cause why the round is started
 * @param given.options how the round is counted
 * @param given.options.uncounted whether the round counts toward no cap
 * @param given.options.conflictOnly the conflict the round resolves, when it answers only a conflict
 */
function roundOrHandBack(given: RoundAt & Readonly<{ options: RoundOptions | undefined }>): Queue {
  const { queue, entry, feedback, now, options } = given;
  const { uncounted = false, conflictOnly } = options ?? {};
  const rounds = entry.rounds ?? 0;
  if (conflictOnly !== undefined && isConflictRoundLeft(entry, conflictOnly)) return queueConflictRound({ ...given, on: conflictOnly });
  if (uncounted && (entry.freeRounds ?? 0) < MAX_FEEDBACK_ROUNDS) return queueUncountedRound(given);
  if (rounds < MAX_FEEDBACK_ROUNDS) return queueRound(given);
  if (isWatched(entry)) return capPlannerRound(queue, entry, { feedback, now });
  return handBack(queue, entry, { handedBack: `The pull requests keep getting feedback: the board answered ${rounds} rounds on its own and stopped. Respond to review starts another. The latest: ${feedback}`, now });
}

/**
 * `queue` with the run of `entry` handed to a person with `handedBack`, which logs at `now` that it needs them when the words are new. PURE.
 * @param queue the board's queue
 * @param entry the run handed to a person
 * @param given the hand-back: its words and the time it is made
 * @param given.handedBack the words the run is handed back with
 * @param given.now the time of the hand-back
 */
function handBack(queue: Queue, entry: Entry, { handedBack, now }: Readonly<{ handedBack: string; now: number }>): Queue {
  const handed = replace(queue, entry.ticket.key, (e) => ({ ...e, handedBack, ...(entry.checkHeads === undefined ? {} : { checkHeads: entry.checkHeads }) }));
  return entry.handedBack === handedBack ? handed : logEvent(handed, entry.ticket.key, { at: now, body: { kind: "needs-you", reason: shortReason(handedBack) ?? handedBack } });
}

/**
 * Red checks at a head the board has not answered reached a run that {@link resumesOnConflict} names, watched or not: a run parked on a question, ended
 * with no outcome, crashed, or handed back. The ticket goes back on the queue as a review round that names the failing checks, resuming the same worker, as
 * {@link feedbackRound} does. At the cap on the board's own rounds a run the board watches goes to the cap round's deciding agent, and any other is handed to a person, who answers with Respond to review.
 * `heads` is recorded with the round, or with the hand-back, so the head is not answered twice.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param given the round: the failing checks, the time it is made, the heads the red checks were answered at, and the round's options
 * @param given.feedback the failing checks, as the round names them
 * @param given.now the time of the round
 * @param given.heads the heads the red checks were answered at, by URL
 * @param given.options the round's findings, and whether it only changes the state
 */
export function checkRound(queue: Queue, key: string, given: Readonly<{ feedback: string; now: number; heads: CheckHeads; options?: RoundOptions }>): Queue {
  const { feedback, now, heads, options } = given;
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "finished" || !resumesOnConflict(entry)) return queue;
  return roundOrHandBack({ queue, entry: withHeads(entry, heads), feedback, now, cause: "checks", options });
}

/**
 * Record what the board did about the red checks of a finished run's pull requests, when it started no round for it: a rerun, or checks named for a person.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param heads the heads the red checks were answered at, by URL
 */
export function recordCheckHeads(queue: Queue, key: string, heads: CheckHeads): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" ? { ...entry, checkHeads: heads } : entry));
}

/**
 * Keep what a watch pass did about a run's red checks (`made`, by URL) on the run `key` of `queue`, a run that was handed a round while the pass read. Merged into the record the entry holds, so a record the round or another writer set meanwhile stays.
 * Written to a finished run and to a review round, which carries `checkHeads` (`carriedFields`); any other entry, such as a fresh retry that starts over, is left as it is. PURE.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param made the heads the watch pass made, by URL
 */
export function keepCheckHeads(queue: Queue, key: string, made: CheckHeads): Queue {
  return replace(queue, key, (entry) => (entry.phase === "finished" || entry.review !== undefined ? { ...entry, checkHeads: { ...entry.checkHeads, ...made } } : entry));
}

/** A run that goes back on the queue for a round: the queue it goes on, the run, the feedback it answers, and the time and cause of the round. */
type RoundAt = Readonly<{ queue: Queue; entry: Entry; feedback: string; now: number; cause: RoundCause }>;

/**
 * `entry` goes back on the queue, at the end, as a review round that answers `feedback`, for `cause`, and counts as one of the board's own rounds.
 * @param given the round
 * @param given.queue the board's queue
 * @param given.entry the run that goes back on the queue
 * @param given.feedback the feedback the round answers
 * @param given.now the time of the round
 * @param given.cause why the round is started
 */
const queueRound = (given: RoundAt): Queue =>
  queuedFor({ ...given, fields: { feedback: given.feedback, rounds: (given.entry.rounds ?? 0) + 1 } });

/**
 * The round that resolves a conflict: the feedback is numbered and may name the pull requests it keeps colliding with, and it writes its conflict counts instead of a round of the board's own, except at an unmoved base.
 * @param given the round
 * @param given.queue the board's queue
 * @param given.entry the run that goes back on the queue
 * @param given.feedback the feedback the round answers
 * @param given.now the time of the round
 * @param given.cause why the round is started
 * @param given.on the conflict the round resolves
 */
const queueConflictRound = (given: RoundAt & Readonly<{ on: ConflictOn }>): Queue =>
  queuedFor({ ...given, fields: { feedback: conflictRoundFeedback(given.queue, given.entry, { on: given.on, feedback: given.feedback }), ...conflictFields(given.entry, given.on) } });

/**
 * The same round, counted toward no cap: it answers only checks that count toward none, and the run's `freeRounds` counts it, so there are at most {@link MAX_FEEDBACK_ROUNDS} of them.
 * @param given the round
 * @param given.queue the board's queue
 * @param given.entry the run that goes back on the queue
 * @param given.feedback the feedback the round answers
 * @param given.now the time of the round
 * @param given.cause why the round is started
 */
const queueUncountedRound = (given: RoundAt): Queue =>
  queuedFor({ ...given, fields: { feedback: given.feedback, rounds: given.entry.rounds ?? 0, freeRounds: (given.entry.freeRounds ?? 0) + 1 } });

/**
 * `entry` goes back on the queue, at the end, as a review round with `fields`, and the log says why.
 * @param given the round and the fields it sets on the run
 * @param given.queue the board's queue
 * @param given.entry the run that goes back on the queue
 * @param given.fields the fields the round sets on the run
 * @param given.now the time of the round
 * @param given.cause why the round is started
 */
function queuedFor(given: RoundAt & Readonly<{ fields: Pick<Entry, "feedback" | "rounds" | "freeRounds" | "conflictRounds" | "conflictBase"> }>): Queue {
  const { queue, entry, fields, now, cause } = given;
  const round: Entry = { ...reviewRound(entry, openPulls(entry), now), ...fields };
  const queued = { ...queue, entries: [...queue.entries.filter((e) => e.ticket.key !== entry.ticket.key), round] };
  return logEvent(queued, entry.ticket.key, { at: now, body: { kind: "round", cause, reason: shortReason(fields.feedback ?? "") } });
}

/**
 * A pull request of a run the board does not watch conflicts with its base: the run is parked, or ended with no outcome, or crashed, and
 * {@link resumesOnConflict} names it. Its ticket goes back on the queue as a review round that answers the conflict and resumes the same worker,
 * as {@link feedbackRound} does for a watched run. At the cap nothing is queued, and no `handedBack` is set: a parked run already reads Needs you.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param given the round: the feedback it answers, the time it is made, and the conflict it resolves
 * @param given.feedback the feedback the round answers
 * @param given.now the time of the round
 * @param given.on the conflict the round resolves
 */
export function conflictRound(queue: Queue, key: string, given: Readonly<{ feedback: string; now: number; on: ConflictOn }>): Queue {
  const { feedback, now, on } = given;
  const entry = find(queue, key);
  const cannotResume = entry === undefined || entry.phase !== "finished" || isWatched(entry) || !resumesOnConflict(entry) || !isConflictRoundLeft(entry, on);
  if (cannotResume) return queue;
  return queueConflictRound({ queue, entry, feedback, now, cause: "conflict", on });
}
