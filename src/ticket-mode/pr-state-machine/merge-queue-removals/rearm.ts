// @ts-check
/** The arm bot's asks: putting a removed pull request back in the queue, why one is not asked for, and the second ask of one that armed nothing. */
import { levelLine } from "../../../lib/text/level-line.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import { ARM_CONFIRM_MS, MAX_REARMS } from "../merge-queue-types.ts";
import type { QueuePull, QueueStep } from "../merge-queue-types.types.ts";
import { answer, hasStartedRound, isApprovedAtHead } from "./head-records.ts";
import { isByQueue, isFailedChecks, newestRemovalOf } from "./removal-reading.ts";

/** What the log says of a pull request still out of the queue after an ask the arm bot refused. */
export const STILL_OUT = "it is still out of the merge queue";

/** What the log and the card say of an ask the arm bot took and armed nothing for. */
const ASKED_TO_NO_EFFECT = `it is still out of the merge queue and unarmed ${ARM_CONFIRM_MS / 60_000} minutes after the arm bot was asked`;

/**
 * A later watch of a head the arm bot was asked about, with no removal since (HEY-361): an ask that was taken and armed nothing is made once more, within {@link MAX_REARMS}. Nothing is asked while the queue has it or auto-merge is on, after a removal a person made,
 * before {@link ARM_CONFIRM_MS}, or by a host that does not say whether it is armed. PURE.
 * @param pull the pull request, as the watch read it
 * @param record the record the entry should hold
 */
export function confirmStep(pull: QueuePull, record: QueueHead): QueueStep {
  const { rearmAskedAt } = record;
  if (rearmAskedAt === undefined) return answer(record);
  if (pull.read.armed === true) return answer(withoutKeys(record, "rearmAskedAt"));
  const newest = newestRemovalOf(pull);
  const isDue = pull.read.armed === false && isFailedChecks(newest) && isByQueue(newest) && pull.now - rearmAskedAt >= ARM_CONFIRM_MS;
  return isDue ? secondAsk(pull, record) : answer(record);
}

/** The second ask of `pull`, or why it is not made. The `record` stays `rearmed` then, so that a removal which follows is still read and answered. */
function secondAsk(pull: QueuePull, record: QueueHead): QueueStep {
  const blocked = noArmBecause(pull, record);
  if (blocked === null) return rearmStep(pull, record, ASKED_TO_NO_EFFECT);
  const note = `removed from the merge queue: ${ASKED_TO_NO_EFFECT}; not armed again: ${blocked}`;
  return answer({ ...withoutKeys(record, "rearmAskedAt"), note }, [levelLine(`${pull.url} was ${note}`, "error")]);
}

/**
 * Why the board does not ask the arm bot to arm the pull request at this record, first or again, or null when it may. PURE.
 * @param pull the pull request, as the watch read it
 * @param pull.canRearm whether the code host can ask the arm bot
 * @param pull.read the code host's read of the pull request
 * @param record the record the entry holds for the head
 */
export function noArmBecause({ canRearm, read }: QueuePull, record: QueueHead): string | null {
  if (!canRearm) return "the code host cannot ask the arm bot";
  if (record.step === "held") return record.held === true ? "it is held from the arm bot" : "it is to be held from the arm bot, which the code host has not done yet";
  if ((record.rearms ?? 0) >= MAX_REARMS) return `the arm bot was asked ${MAX_REARMS} times at this head already`;
  if (!isApprovedAtHead(read)) return "it is not approved at this head";
  if (read.conflicting) return "it conflicts with its base";
  return null;
}

/**
 * Put the pull request back in the queue, for `because` (A11-295). The arm bot is asked once and counted ({@link MAX_REARMS} for a head); it re-reads the pull request itself and arms it only when it is approved and held by nobody. What is NOT asked is said, in the log and on the
 * card, with why: the pull request is held from the arm bot, not approved at this head, conflicts, was armed {@link MAX_REARMS} times at this head already, or the code host cannot ask. For a record of a head a round was started at, this is also the end of that round
 * (`roundEnded`). PURE.
 * @param pull the pull request, as the watch read it
 * @param record the record the entry should hold
 * @param because what the board asks the arm bot for, or why it does not
 */
export function rearmStep(pull: QueuePull, record: QueueHead, because: string): QueueStep {
  const blocked = noArmBecause(pull, record);
  if (blocked === null) return { do: "ask-arm-bot", record, because };
  const rest = withoutKeys(record, "refused");
  const note = `removed from the merge queue: ${because}; not armed again: ${blocked}`;
  const kept = record.step === "held" && record.note !== undefined ? record.note : note;
  return answer({ ...rest, step: record.step === "held" ? "held" : "named", ...(hasStartedRound(record) && { roundEnded: true }), note: kept }, [levelLine(`${pull.url} was ${note}`, "error")]);
}
