// @ts-check
/** The hold from the arm bot after repeated removals, and what follows it. */
import type { QueueRemoval } from "../../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import { HOLD_AFTER } from "../merge-queue-types.ts";
import type { AfterHold, QueuePull, QueueStep } from "../merge-queue-types.types.ts";
import { answer, hasStartedRound, isShowingNothing, sayingFirst } from "./head-records.ts";
import type { HoldStepOptions, OtherAnswer } from "./hold.types.ts";
import { confirmStep, rearmStep,STILL_OUT } from "./rearm.ts";
import { failedCount, headOf, isFailedChecks, namedNote, newestRemovalOf, queueOf } from "./removal-reading.ts";

/** The reasons that are a merge conflict. */
const CONFLICT = /conflict/i;

/**
 * What follows the hold, with the record it left. PURE.
 * @param pull the pull request, as the watch read it
 * @param record the record the hold left
 * @param followUp what follows the hold
 */
export const afterHold = (pull: QueuePull, record: QueueHead, followUp: AfterHold): QueueStep => ("repeated" in followUp ? repeatedRest(pull, followUp.repeated, record) : answer(record, [], followUp.round));

/**
 * The rest of a removal at a head the board answered with a round, once it is counted (`record`): the pull request goes back in the queue when the round ends (the head unmoved, the pull request out of the queue), and again after each removal that follows, until the re-arms
 * are spent or the hold stops them. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the head was answered with
 * @param record the record of the removal, once counted
 */
export function repeatedRest(pull: QueuePull, known: QueueHead, record: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const count = failedCount(queue);
  const newest = newestRemovalOf(pull);
  if (!isFailedChecks(newest)) return namedIfSilent(pull, record, newest);
  if (!hasStartedRound(known) || !pull.roundOver) return answer(record);
  const marked: QueueHead = { ...record, roundStarted: true };
  if (record.roundEnded !== true) return rearmStep(pull, marked, "its round ended with no push and it is still out of the queue");
  if (count <= known.removals && record.refused === undefined) return confirmStep(pull, record);
  return rearmStep(pull, marked, count > known.removals ? "it was removed again after its round" : STILL_OUT);
}

/**
 * The answer to a removal for another reason (a conflict, a person) at a head already answered, once it is counted and held: `record`, and when it shows nothing, since the pull request went back in the queue, the card names the removal and the log says it, the rest of the
 * record standing, so the pull request never sits out of the queue with no reason shown (A11-437). PURE.
 * @param pull the pull request, as the watch read it
 * @param record the record of the removal, once counted
 * @param removal the removal the board does not answer
 */
export function namedIfSilent(pull: QueuePull, record: QueueHead, removal: QueueRemoval): QueueStep {
  if (!isShowingNothing(record)) return answer(record);
  const note = namedNote(removal);
  return answer({ ...record, note }, [`${note} (${pull.url})`]);
}

/**
 * The newest removal sent to the run (A11-371): a removal for failed checks is answered as a first one is, with the record of the rerun; any other is answered as such, with the rerun spent for this head. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the entry holds for the head
 */
export function toTheRun(pull: QueuePull, known: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const newest = newestRemovalOf(pull);
  const count = failedCount(queue);
  return isFailedChecks(newest) ? { do: "read-failure", removal: newest, count, prior: known } : answerOther({ pull, removal: newest, count, retried: { retried: true } });
}

/**
 * The answer to the newest removal of a pull request when it is not one for failed checks: a conflict starts a round, any other reason is named on the card and starts none; `retried` says the head's rerun was made already (A11-371). PURE.
 * @param options the answer's parts
 * @param options.pull the pull request, as the watch read it
 * @param options.removal the newest removal
 * @param options.count the removals for failed checks at the head
 * @param options.retried whether the head's rerun was made already
 */
export function answerOther(options: OtherAnswer): QueueStep {
  const { pull, removal, count, retried = {} } = options;
  const head = headOf(pull);
  if (CONFLICT.test(removal.reason)) return holdStep({ pull, record: { head, step: "round", removals: count, ...retried }, count, followUp: { round: { kind: "conflict", removal } } });
  const note = namedNote(removal);
  return sayingFirst([`${note} (${pull.url})`], holdStep({ pull, record: { head, step: "named", removals: count, note, ...retried }, count, followUp: {} }));
}

/**
 * `record` as it is below the limit, and held from the arm bot at it: then what follows the hold. PURE.
 * @param options the hold's parts
 * @param options.pull the pull request, as the watch read it
 * @param options.record the record the entry should hold
 * @param options.count the removals for failed checks at the head
 * @param options.followUp what follows the hold
 */
export function holdStep(options: HoldStepOptions): QueueStep {
  const { pull, record, count, followUp } = options;
  return count < HOLD_AFTER ? afterHold(pull, record, followUp) : { do: "hold", record, count, followUp };
}
