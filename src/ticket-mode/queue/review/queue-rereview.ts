// @ts-check
import { isWatched } from "../../board-view/pull-status-and-notes/pull-watch.ts";
import { type Entry, find, type Queue, replace } from "../queue-entries-and-outcomes.ts";
import { hasRoundsLeft, MAX_FEEDBACK_ROUNDS } from "../queue-transitions.ts";
import { capPlannerRound } from "../rounds/queue-cap.ts";
import { logEvent, shortReason } from "../run-log.ts";
import type { PostedBlock, RereviewDue, RereviewStart } from "./queue-rereview.types.ts";

/**
 * Whether a running run's agent is not working now: it sits on a dialog or a prompt (`waiting`), or idle on a `working` note. PURE.
 * @param entry the run to judge
 */
const isIdleWhileRunning = (entry: Entry): boolean => entry.phase === "running" && (entry.waiting === true || entry.working?.idleSince !== undefined);

/**
 * Whether a run that holds a blocked pull request may be asked for a re-review now: its worker is not working, and the planner has not set it waiting on another ticket. A finished run, in any outcome, is asked
 * unless it was handed back for want of a round; a running one
 * on a dialog or idle on a `working` note only while it has a round left, since a hand-back is a finished run's and the end of the run would drop it (a run with none waits for its end, and is handed back then). A queued or
 * starting run, and a running one last seen working, wait for a sweep that finds it stopped. The look waits only for a worker that is working now, so the reviewer never reads a body the worker is still editing.
 * @param entry the run that holds the blocked pull request
 */
export const canRereview = (entry: Entry): boolean =>
  entry.waitingOnTicket === undefined && (entry.phase === "finished" ? entry.handedBack === undefined || hasRoundsLeft(entry) : isIdleWhileRunning(entry) && hasRoundsLeft(entry));

/**
 * Whether a run, `entry`, may be asked for the re-review a person's answer to a `needs a decision` is owed: its worker is not working, and the planner has not set it waiting on another ticket. Neither a hand-back nor the round cap stops it, since
 * the cap ends a dispute between worker and reviewer, and a person's decision is no part of one. PURE.
 * @param entry the run that holds the pull request a person answered
 */
export const canRereviewDecision = (entry: Entry): boolean => entry.waitingOnTicket === undefined && (entry.phase === "finished" || isIdleWhileRunning(entry));

/**
 * Whether the block starts a worker round that answers it: the run is watched, so the block queues it a feedback round (`isWatched`), or it is in a round queued since the block was posted, which is that round under way. PURE.
 * @param entry the run that holds the blocked pull request
 * @param block the block, with the time it was posted
 */
const isRoundAnswer = (entry: Entry, block: PostedBlock): boolean =>
  isWatched(entry) || (entry.phase !== "finished" && entry.review !== undefined && entry.queuedAt >= block.at);

/**
 * The description lines that changed, as an answer to `block`, of a pull request `entry` holds (none: no run holds it, and every change counts). For a run the block starts a worker round for ({@link isRoundAnswer}), only once that
 * round has ended after the block was posted: a description edited while the reviewer was still reading was not made in answer to it, and the worker's round is what answers it. Any other run gets no round
 * for the block, so its `finishedAt` never moves past it, and every change since the head's last look counts. PURE.
 * @param entry the run that holds the pull request, or none when no run holds it
 * @param block the block, with the time it was posted
 * @param changed the description lines that changed since the head's last look
 */
export function bodyAnswersBlock<Line>(entry: Entry | undefined, block: PostedBlock, changed: readonly Line[]): readonly Line[] {
  if (entry === undefined || !isRoundAnswer(entry, block)) return changed;
  return (entry.finishedAt ?? 0) > block.at ? changed : [];
}

/**
 * A re-review of a run's blocked head was started: it counts as one of the board's own rounds (`rounds` goes up by one), and no worker is queued, since the worker already answered. The caller
 * has checked `hasRoundsLeft` first. A run that {@link canRereview} does not admit is left alone: its worker is still at work. PURE.
 * A finding answered without a commit earns the reviewer another look at the same head, and that look counts as a round, so a dispute ends at `MAX_FEEDBACK_ROUNDS`.
 * @param queue the queue the run is on
 * @param key the ticket's key
 * @param options when the re-review was started, and the block it answered
 * @param options.now when the re-review was started, in milliseconds since the epoch
 * @param options.answered the block the re-review answers
 */
export function countRereview(queue: Queue, key: string, { now, answered }: RereviewStart): Queue {
  const before = find(queue, key);
  if (before === undefined || !canRereview(before)) return queue;
  const counted = replace(queue, key, (entry) => ({ ...entry, rounds: (entry.rounds ?? 0) + 1 }));
  return logRereview(counted, key, { now, answered });
}

/**
 * Logs on the run `key` of `queue` that a re-review was started, as `event` says: at `event.now`, with how its review was `event.answered`; it counts nothing. PURE.
 * @param queue the queue the run is on
 * @param key the ticket's key
 * @param event when the re-review was started, and the block it answered
 */
export const logRereview = (queue: Queue, key: string, event: RereviewStart): Queue =>
  logEvent(queue, key, { at: event.now, body: { kind: "round", cause: "rereview", reason: event.answered === undefined ? null : shortReason(event.answered) } });

/**
 * A re-review is due and the finished run has no round left: as a capped feedback round does, a run the board watches goes to the cap round's deciding agent and one it does not watch is handed to a person, naming `answered`, the block that
 * was answered; the caller starts no reviewer. `now` is when; without it the run is handed back.
 * A run that is already handed back is left as it is, so a sweep that finds the same answer again says nothing more. A run that is not finished is left alone too: the end of the run drops a hand-back, and
 * {@link canRereview} keeps a running one with no round left waiting for its end. PURE.
 * A watched run goes to the cap round's deciding agent and not to a person, because the cap is not on the escalation list, with or without a configured planner.
 * @param queue the queue the run is on
 * @param key the ticket's key
 * @param options the block that was answered, and when the re-review is due
 * @param options.answered the block that was answered
 * @param options.now when the re-review is due, in milliseconds since the epoch
 */
export function rereviewAtCap(queue: Queue, key: string, { answered, now }: RereviewDue): Queue {
  const entry = find(queue, key);
  if (entry === undefined || entry.phase !== "finished" || entry.handedBack !== undefined) return queue;
  if (now !== undefined && isWatched(entry)) return capPlannerRound(queue, entry, { feedback: answered, now });
  const handedBack = `The pull requests keep getting feedback: the board answered ${entry.rounds ?? MAX_FEEDBACK_ROUNDS} rounds on its own and stopped. Respond to review starts another. The latest: ${answered}`;
  const handed = replace(queue, key, (held) => ({ ...held, handedBack }));
  return logEvent(handed, key, { at: now, body: { kind: "needs-you", reason: shortReason(handedBack) ?? handedBack } });
}
