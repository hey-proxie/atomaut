// @ts-check
/**
 * The answers to a pull request's removals from the merge queue: the record a head keeps, the round, the hold and the arm bot's asks. PURE: it reads no file, network or clock.
 */
import { present } from "../../lib/present.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PullQueue, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { NOT_MERGING_MINUTES } from "../board-view/not-merging.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { HoldStepOptions, OtherAnswer, RearmedWithoutRound } from "./merge-queue-removals.types.ts";
import { ARM_CONFIRM_MS, HOLD_AFTER, MAX_REARMS } from "./merge-queue-types.ts";
import type { AfterHold, QueuePull, QueueRound, QueueStep, Step } from "./merge-queue-types.types.ts";

/** The reason the queue gives for a removal after a failed `merge_group` run. */
const FAILED_CHECKS = /^failed_checks$/i;
/** The reasons that are a merge conflict. */
const CONFLICT = /conflict/i;
/** The account the queue itself removes as: a removal by anyone else is a person's decision. */
const QUEUE_ACTOR = /^github-merge-queue(?:\[bot\])?$/i;

/** What the log says of a pull request still out of the queue after an ask the arm bot refused. */
const STILL_OUT = "it is still out of the merge queue";

/** Whether the queue's `reason` says it removed the pull request after a failed `merge_group` run. PURE. */
export const isFailedChecks = ({ reason }: QueueRemoval): boolean => FAILED_CHECKS.test(reason);

/** Whether `actor` is the queue itself: a removal by anybody else, or by nobody the host names, may be a person's. PURE. */
export const isByQueue = ({ actor }: QueueRemoval): boolean => actor !== null && QUEUE_ACTOR.test(actor);

/** What the log and the card say of an ask the arm bot took and armed nothing for. */
const ASKED_TO_NO_EFFECT = `it is still out of the merge queue and unarmed ${ARM_CONFIRM_MS / 60_000} minutes after the arm bot was asked`;

/**
 * The removals for failed checks since the head last moved. PURE.
 * @param queue the pull request's queue, as the code host reads it
 */
const failedCount = (queue: PullQueue): number => queue.removals.filter(isFailedChecks).length;

/**
 * The head of a pull request, which the watch answers nothing for without one.
 * @param pull the pull request, as the watch read it
 */
export const headOf = (pull: QueuePull): string => present(pull.read.head, "the head of the pull request");

/** The queue of `pull`, which the watch answers nothing for without one. */
const queueOf = (pull: QueuePull): PullQueue => present(pull.read.queue, "the queue of the pull request");

/** The newest removal of `pull`, which was removed at least once since its head last moved. */
const newestRemovalOf = (pull: QueuePull): QueueRemoval => present(queueOf(pull).removals.at(-1), "the newest removal of the pull request");

/**
 * The answer that holds `record`, with what the log says. PURE.
 * @param record the record the entry should hold for the pull request
 * @param say the lines the log says first
 * @param round the round to brief, if one is due
 */
export const answer = (record: QueueHead | undefined, say: readonly string[] = [], round?: QueueRound): Step<"answer"> => ({ do: "answer", record, ...(say.length > 0 && { say }), ...(round !== undefined && { round }) });

/**
 * `step` with `lines` said before it. PURE.
 * @param lines the lines the log says first
 * @param step the step that follows them
 */
export const sayingFirst = (lines: readonly string[], step: QueueStep): QueueStep => (lines.length === 0 ? step : { ...step, say: [...lines, ...(step.say ?? [])] });

/**
 * The card's words for a pull request removed `count` times, naming the jobs that failed, and what is wrong with the hold when something is. PURE.
 * @param count how many removals for failed checks there were
 * @param jobs the names of the failed jobs
 * @param trouble what is wrong with the hold, if anything
 */
export const removedNote = (count: number, jobs: readonly string[], trouble?: string): string =>
  `removed from the merge queue ${count} times${jobs.length === 0 ? "" : `: ${jobs.join(", ")}`}${trouble === undefined ? "" : `, and ${trouble}`}`;

/**
 * Whether the pull request is approved at its head as the host says: the newest verdict on the head approves and GitHub's decision does not ask for another. The verdict is anyone's but the workers' own, the board's reviewer
 * included (A11-397): `isApprovedAtHead` leaves the reviewer out, so that its approval is no person's answer to the worker's feedback, and a pull request only the reviewer approved would never be armed again. A newest verdict
 * that asks for changes refuses it, whoever wrote it, as the card and the wait on a pull request read it. PURE.
 * @param read the pull request's read from the code host
 * @param read.approvedAtHead whether a verdict at the head approves it, the board's reviewer aside
 * @param read.verdictAtHead the newest verdict at the head
 * @param read.reviewDecision the code host's review decision for the pull request
 */
export const isApprovedAtHead = ({ approvedAtHead: approved, verdictAtHead, reviewDecision }: QueuePull["read"]): boolean =>
  (approved || verdictAtHead === "approved") && verdictAtHead !== "changes-requested" && (reviewDecision ?? "approved") === "approved";

/**
 * Whether a round was started at the record's head: a record written before A11-295 is a round when it says so and names its jobs. PURE.
 * @param record the record the entry holds for the head
 */
export const hasStartedRound = (record: QueueHead): boolean => record.roundStarted === true || (record.step === "round" && record.jobs !== undefined);

/**
 * Whether the record only names a removal for another reason: it has no failed job, so no round was ever owed for it. PURE.
 * @param record the record the entry holds for the head
 */
const isNamedOnly = (record: QueueHead): boolean => record.step === "named" && record.jobs === undefined;

/**
 * The re-arms and the rerun a record carries to the next answer at its head. PURE.
 * @param prior the record the head had before, if any
 */
export const carriedFrom = (prior: QueueHead | undefined): Pick<QueueHead, "rearms" | "retried"> => {
  const rearms = prior?.rearms ?? 0;
  return { ...(rearms !== 0 && { rearms }), ...(prior?.retried === true && { retried: true }) };
};

/**
 * What follows the hold, with the record it left. PURE.
 * @param pull the pull request, as the watch read it
 * @param record the record the hold left
 * @param followUp what follows the hold
 */
export const afterHold = (pull: QueuePull, record: QueueHead, followUp: AfterHold): QueueStep => ("repeated" in followUp ? repeatedRest(pull, followUp.repeated, record) : answer(record, [], followUp.round));

/**
 * Whether the card shows nothing for a record: it is no round, and its line was cleared when the pull request went back in the queue. PURE.
 * @param record the record the entry holds for the head
 */
const isShowingNothing = (record: QueueHead): boolean => record.note === undefined && record.step !== "round";

/**
 * The rest of a removal at a head the board answered with a round, once it is counted (`record`): the pull request goes back in the queue when the round ends (the head unmoved, the pull request out of the queue), and again after each removal that follows, until the re-arms
 * are spent or the hold stops them. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the head was answered with
 * @param record the record of the removal, once counted
 */
function repeatedRest(pull: QueuePull, known: QueueHead, record: QueueHead): QueueStep {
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
function namedIfSilent(pull: QueuePull, record: QueueHead, removal: QueueRemoval): QueueStep {
  if (!isShowingNothing(record)) return answer(record);
  const note = namedNote(removal);
  return answer({ ...record, note }, [`${note} (${pull.url})`]);
}

/**
 * The card's words for a removal the board does not answer: its reason, and who removed it when that was not the queue. PURE.
 * @param removal the removal the board does not answer
 * @param removal.reason the reason the queue gives for the removal
 * @param removal.actor who removed the pull request, or null
 */
function namedNote({ reason, actor }: QueueRemoval): string {
  const by = actor === null || QUEUE_ACTOR.test(actor) ? "" : ` by ${actor}`;
  return `removed from the merge queue${by}: ${reason}`;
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
 * A watch of `pull` at a head the record `known` is for, or with no record: a queued pull request the board put back says so no more; one never removed may be owed its first ask (HEY-56); else the newest removal is answered. A removal that follows that ask
 * is answered as a first removal is. PURE.
 * @param pull the pull request, as the watch read it
 * @param known the record the entry holds for the head, if any
 */
export function atHead(pull: QueuePull, known: QueueHead | undefined): QueueStep {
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
 * (`unarmedSince`), and again only while the ask `known` holds is refused. It is no re-arm, so it counts toward no {@link MAX_REARMS}. PURE.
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
 * A later watch of a head the arm bot was asked about, with no removal since (HEY-361): an ask that was taken and armed nothing is made once more, within {@link MAX_REARMS}. Nothing is asked while the queue has it or auto-merge is on, after a removal a person made,
 * before {@link ARM_CONFIRM_MS}, or by a host that does not say whether it is armed. PURE.
 * @param pull the pull request, as the watch read it
 * @param record the record the entry should hold
 */
function confirmStep(pull: QueuePull, record: QueueHead): QueueStep {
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
 * The answer to the newest removal of a pull request when it is not one for failed checks: a conflict starts a round, any other reason is named on the card and starts none; `retried` says the head's rerun was made already (A11-371). PURE.
 * @param options the answer's parts
 * @param options.pull the pull request, as the watch read it
 * @param options.removal the newest removal
 * @param options.count the removals for failed checks at the head
 * @param options.retried whether the head's rerun was made already
 */
function answerOther(options: OtherAnswer): QueueStep {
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
 * `record` without the line the card shows, and without an ask the arm bot refused: the pull request is in the queue. A rerun still to be judged is given up (A11-371): the pull request is queued, and the rerun was made for this head. PURE.
 * @param record the record the entry holds for the head
 */
function withoutNote(record: QueueHead): QueueHead {
  const rest = withoutKeys(record, "note", "refused", "retry", "rearmAskedAt");
  return record.step === "retrying" ? { ...rest, step: "rearmed" } : rest;
}
