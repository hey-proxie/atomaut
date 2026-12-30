// @ts-check
/**
 * The answers to a pull request's removals from the merge queue: the record a head keeps, the round, the hold and the arm bot's asks. PURE: it reads no file, network or clock.
 */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { NOT_MERGING_MINUTES } from "../board-view/pull-requests/not-merging.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { RearmedWithoutRound } from "./merge-queue-removals.types.ts";
import { answer, hasStartedRound, isNamedOnly, withoutNote } from "./merge-queue-removals/head-records.ts";
import { answerOther, holdStep, namedIfSilent, repeatedRest, toTheRun } from "./merge-queue-removals/hold.ts";
import { confirmStep, noArmBecause, rearmStep,STILL_OUT } from "./merge-queue-removals/rearm.ts";
import { failedCount, headOf, isFailedChecks, newestRemovalOf, queueOf } from "./merge-queue-removals/removal-reading.ts";
import { HOLD_AFTER } from "./merge-queue-types.ts";
import type { QueuePull, QueueStep } from "./merge-queue-types.types.ts";

/**
 * A watch of `pull` at a head the record `known` is for, or with no record: a queued pull request the board put back says so no more; one never removed may be owed its first ask (HEY-56); else the newest removal is answered. A removal that follows that ask
 * is answered as a first removal is. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the entry holds for the head, if any
 */
export function removalAtHead(pull: QueuePull, known: QueueHead | undefined): QueueStep {
  const queue = queueOf(pull);
  const newest = queue.removals.at(-1);
  const requeued = queue.queued && (known?.step === "rearmed" || known?.step === "retrying");
  if (requeued) return answer(withoutNote(known));
  if (queue.queued) return answer(known);
  if (newest === undefined) return onNeverRemoved(pull, known);
  return onRemoved(pull, known?.step === "asked" ? undefined : known, newest);
}

/**
 * The `newest` removal of `pull`, as a first one or as a repeat of what `known` holds. A head that was only named for another reason (no round, no failed job) is still owed the round a removal for failed checks gets. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the entry holds for the head, if any
 * @param newest the newest removal
 */
function onRemoved(pull: QueuePull, known: QueueHead | undefined, newest: QueueRemoval): QueueStep {
  const named = known !== undefined && isNamedOnly(known) && isFailedChecks(newest) ? known : undefined;
  const current = named === undefined ? known : undefined;
  if (current?.step === "retrying") return onRetrying(pull, current);
  if (current !== undefined) return onRepeated(pull, current);
  const count = failedCount(queueOf(pull));
  return isFailedChecks(newest) ? { do: "read-failure", removal: newest, count, prior: named?.retried === true ? named : undefined } : answerOther({ pull, removal: newest, count });
}

/**
 * Whether `known`, the record of a head nothing was removed at, leaves the arm bot still to be asked: there is none, or the ask it holds was refused. PURE.
 * @param known the record the entry holds for the head, if any
 */
const isFirstAskOwed = (known: QueueHead | undefined): boolean => known === undefined || (known.step === "asked" && known.armAskedAt === undefined);

/**
 * A watch of `pull`, which is out of the queue and was never removed from it since its head last moved (HEY-56): the arm bot is asked once for the head when the watch has found it approved, green and unarmed for too long
 * (`unarmedSince`), and again only while the ask `known` holds is refused. It is no re-arm, so it counts toward no `MAX_REARMS`. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the entry holds for the head, if any
 */
function onNeverRemoved(pull: QueuePull, known: QueueHead | undefined): QueueStep {
  if (pull.unarmedSince === undefined || !isFirstAskOwed(known)) return answer(known);
  const record: QueueHead = known ?? { head: headOf(pull), step: "asked", removals: 0 };
  if (noArmBecause(pull, record) !== null) return answer(known);
  return { do: "ask-arm-bot", record, because: `approved, green and unarmed for ${NOT_MERGING_MINUTES} minutes` };
}

/**
 * A removal at a head the board already answered. It starts no second round, however often it repeats (A11-154), with one exception: a head answered with a re-arm that no round was started at (A11-295), whose next removal is answered as a first one is. The removals are counted, and
 * the {@link HOLD_AFTER}th for failed checks with no push between holds the pull request from the arm bot (a hold the code host refused is asked for again), naming the jobs of the newest removal's run. PURE.
 * @param pull the pull request, as the watch read it
 * @param recorded the record the entry holds for the head; a removal since its ask of the arm bot shows that the ask armed it
 */

function onRepeated(pull: QueuePull, recorded: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const newest = newestRemovalOf(pull);
  const count = failedCount(queue);
  const known = count > recorded.removals ? withoutKeys(recorded, "rearmAskedAt") : recorded;
  if (known.step === "rearmed" && !hasStartedRound(known)) return onRearmedWithoutRound({ pull, known, newest, count });
  if (count < HOLD_AFTER) return repeatedRest(pull, known, known.removals === count ? known : { ...known, removals: count });
  if (known.held === true && known.removals === count) return repeatedRest(pull, known, known);
  if (known.removals === count) return holdStep({ pull, record: known, count, followUp: { repeated: known } });
  return isFailedChecks(newest) ? { do: "read-jobs", known, removal: newest, count } : holdStep({ pull, record: { ...known, jobs: known.jobs ?? [] }, count, followUp: { repeated: known } });
}

function onRearmedWithoutRound({ pull, known, newest, count }: RearmedWithoutRound): QueueStep {
  if (!isFailedChecks(newest)) return namedIfSilent(pull, known, newest);
  if (count > known.removals) return { do: "read-failure", removal: newest, count, prior: known };
  return known.refused === undefined ? confirmStep(pull, known) : rearmStep(pull, known, STILL_OUT);
}

/**
 * A record that says `retrying`, at a watch: the runs are read unless the pull request was removed again meanwhile (someone armed it by hand), or for another reason, which goes to the run. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the entry holds for the head
 */
function onRetrying(pull: QueuePull, known: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const { retry } = known;
  if (retry === undefined || failedCount(queue) > known.removals || !isFailedChecks(newestRemovalOf(pull))) return toTheRun(pull, known);
  return { do: "read-runs", known: { ...known, retry } };
}
