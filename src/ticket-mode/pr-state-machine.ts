// @ts-check
// module: the pull request's check, merge-queue and settle states as one pure state machine (A11-437) -- what the board does next about the red and the cancelled checks of a pull request at its head, about the merge queue's removals of it, and about a run its pull requests settle, from the record it holds and what it read: wait (and why), read, rerun, start a round, ask the arm bot, hold it, complete the ticket or name a person. It reads no file, network or clock: the caller does what a step names and feeds the result back
//
// THE RERUN BOUNDS. A red check is rerun at one head for three reasons: before a worker is asked, when the code failed it (A11-300); when the worker's reply after a round says the failure is not its change's (A11-300); and when its log shows the
// infrastructure failing (A11-154). Red again after the rerun for its reason, it is named for a person. The record of a head keeps only its last answer, so an infrastructure rerun can come again after the rerun a reply asked for, but a round's
// replies are read once for a head (`PoolContext.repliesRead`), so the reruns of one check at one head are at most {@link RED_RERUNS_PER_HEAD}. A cancelled required run that blocks an approved, armed pull request is rerun at most {@link MAX_CANCELLED_RERUNS} times for a head (A11-342, A11-403),
// and a refused rerun is asked again at most {@link MAX_REFUSALS} times. `pr-state-machine.test.ts` feeds random event sequences to these functions and checks the bounds, that every wait gives a reason, and that each end state is reachable.
//
// THE MERGE QUEUE'S BOUNDS (step 2). A removal from the merge queue is answered once for a head (A11-264): the failed jobs of its `merge_group` run are rerun at most {@link QUEUE_RERUNS_PER_HEAD} time before a worker is asked (A11-371), the arm bot is asked to arm the pull request
// again at most {@link MAX_REARMS} times (A11-295), a pull request nothing removed is asked about once while it sits approved, green and unarmed (HEY-56), at most one round is started, and the {@link HOLD_AFTER}th removal for failed checks with no push between holds it from the arm bot. `queueStep` decides each of these; `pool-merge-queue.ts` makes the reads, the rerun, the asks and
// the label calls a step names, and briefs the round. `pr-state-machine-queue.test.ts` feeds random sequences of removals, pushes, approvals, reruns and refusals to it and checks the same three properties.
//
// THE SETTLE STATES (step 3). A run's pull requests settle it once every one has merged or closed: complete with one merged, a person asked with all closed unmerged, and a wait, with its reason, while one is open or unread (A11-173). `settleStep` decides it, and
// `reviewAtHead` reads a head's review for readiness (A11-179), which the cancelled gate turns on (A11-342); `pool-settle.ts` acts on both. `pr-state-machine-settle.test.ts` feeds random sequences to it and checks the same three properties.
import type {
  CiRun, PullQueue, QueueFailure, QueueRemoval,
} from "../plugins/contracts/code-host.ts";
import { type CheckHead } from "./board-view/view-types-and-filters.ts";
import type { FlakeCandidate } from "./board-view/check-rerun-record.ts";
import type { QueueHead, QueueRetry } from "./board-view/queue-head.ts";
import { NOT_MERGING_MINUTES } from "./board-view/not-merging.ts";
import { failedTestOf } from "./failure-words.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { CONFLICT, FAILED_CHECKS, HOLD_AFTER, MAX_REARMS, RETRY_WAIT_MS, STILL_OUT, carriedFrom, checkNames, namedNote, noArmBecause, onLogs, onRefused, passOnRerun, removedNote, rerunRecord, rerunVerdict, runIdOf, runStillGoing, shortHead, stillTheRerunFailure, withoutNote } from "./pr-state-machine-transitions.ts";
import type { CheckEvent, CheckStep, ChecksRead, FailedRead, QueuePull, QueueRound, ReadCheck, ReadJob } from "./pr-state-machine-transitions.ts";
export { HOLD_AFTER, MAX_CANCELLED_RERUNS, MAX_REARMS, MAX_REFUSALS, QUEUE_RERUNS_PER_HEAD, RED_RERUNS_PER_HEAD, RERUN_REASONS, RERUN_SETTLE_MS, RERUN_WAIT_MS, RETRY_WAIT_MS, cancelledStep, checkNames, isUnsettledRerun, removedNote, reviewAtHead, settleStep, shortHead, takenRerun } from "./pr-state-machine-transitions.ts";
export type { CancelledStep, CancelledTries, CheckEvent, CheckStep, ChecksRead, FailedRead, QueuePull, QueueRound, ReadCheck, ReadJob, ReadReds, RerunReason, SettleStep } from "./pr-state-machine-transitions.ts";

const NOTHING: CheckStep = { do: "nothing" };

/**
 * THE TRANSITION OF A PULL REQUEST'S RED CHECKS (A11-154, A11-300). `known` is the record the board holds for the pull request; `event` is what it found. The step says what to do next; a step that reads or reruns is answered by
 * the next event. PURE: it reads no file, network or clock.
 */
export function checkStep(known: CheckHead | undefined, event: CheckEvent): CheckStep {
  switch (event.on) {
    case "watch": return onWatch(known, event.read, event.now);
    case "logs": return onLogs(known, event.head, event.reds, event.now);
    case "unrelated-reply": return onUnrelatedReply(event.head, event.checks, event.now);
    case "refused": return onRefused(event.head, event.rerun, event.why);
  }
}

/** A round's worker replied that its red checks are not its change's (A11-300): rerun them once, unless there are none or one has no job to rerun. PURE. */
function onUnrelatedReply(head: string, checks: readonly ReadCheck[], now: number): CheckStep {
  if (checks.length === 0 || checks.some(({ detailsUrl }) => detailsUrl === null)) return NOTHING;
  const note = `Reran ${checkNames(checks)} on ${shortHead(head)}: the worker's reply says the failure is not from the change`;
  return { do: "rerun", for: "reply", checks, record: rerunRecord(head, note, "reply", now, checks.filter(({ infrastructure }) => infrastructure === null)), own: checks, infrastructure: [] };
}

/** What a watch of a pull request does first: its end, when it merged or was closed; nothing without a head; record a rerun's pass; else {@link afterPass}. PURE. */
function onWatch(known: CheckHead | undefined, read: ChecksRead, now: number): CheckStep {
  const { head, state } = read;
  if (state === "merged" || state === "closed") return { do: "end", as: state };
  if (head === null) return NOTHING;
  const rest = afterPass(known, { ...read, head }, now);
  return passOnRerun(known, read, rest) ?? rest;
}

/** What a watch does once no rerun pass is to be recorded: nothing when nothing is red or the head is answered, a wait while the run or the rerun is not done, the replies at a round's end, else the logs. PURE. */
function afterPass(known: CheckHead | undefined, read: ChecksRead & { head: string }, now: number): CheckStep {
  if (read.failing.length === 0) return NOTHING;
  const atHead = known?.head === read.head;
  const reran = atHead && known.step === "rerun";
  const looked = atHead && known.step === "not-ours";
  // A head answered already: a round that ended with its checks still red may have a reply that says the failure is not the change's (A11-300).
  if (atHead && !reran && !looked) return known.step === "round" ? { do: "read-replies" } : NOTHING;
  if (reran && stillTheRerunFailure(known, read, now)) return { do: "wait", reason: `the rerun at ${shortHead(read.head)} has not replaced the failure it reran on the code host yet` };
  // The failed jobs of a run are rerun only once the run has finished: a head not answered yet waits for its running checks, before any log is read (A11-300).
  if (!reran && !looked && runStillGoing(read, now)) return { do: "wait", reason: `${read.failing.join(", ")} failed at ${shortHead(read.head)} while the run's other checks are still running: the failed jobs are rerun once it finishes` };
  return { do: "read-logs", reran: reran ? known : undefined };
}

// The merge queue's removals (A11-264, A11-295, A11-371): step 2 of 3

/** What follows a hold: the answer, with the round it starts if one, or the rest of the answer to a removal at a head already answered (`known`). */
export type AfterHold = Readonly<{ round?: QueueRound }> | Readonly<{ repeated: QueueHead }>;

/**
 * What the board does next about a pull request's removals, from {@link queueStep}; `say` is what the log says first, each line after the ticket's key:
 * - `answer`: the record the entry should hold for the pull request (none: drop what it held), and the round to brief when one is due;
 * - `release`: lift the hold from the arm bot at the head the pull request moved off, and feed `released` back;
 * - `read-runs`: read the conclusion of the merge group's runs a rerun is waiting on, and feed `runs` back;
 * - `read-failure`: read the `merge_group` run behind `removal` and the logs of its jobs, and feed `failure` back;
 * - `read-jobs`: read the run behind the newest removal for the names of its failed jobs, which the hold names, and feed `jobs` back;
 * - `rerun-jobs`: rerun the merge group's failed jobs at `addresses` (A11-371), and feed `rerun-jobs` back;
 * - `record-flakes`: write each of `candidates` at `head` to the flake log (a log that cannot be written is said), then do `then`;
 * - `ask-arm-bot`: ask the arm bot to arm the pull request, again after a removal (A11-295) or first where nothing removed it (HEY-56), and feed `armed` back with the time of the ask;
 * - `hold`: put the hold from the arm bot on the pull request (A11-264), and feed `held` back.
 */
export type QueueStep = Readonly<{ say?: readonly string[] }> & (
  | Readonly<{ do: "answer"; record: QueueHead | undefined; round?: QueueRound }>
  | Readonly<{ do: "release"; record: QueueHead }>
  | Readonly<{ do: "read-runs"; known: QueueHead & { retry: QueueRetry } }>
  | Readonly<{ do: "read-failure"; removal: QueueRemoval; count: number; prior: QueueHead | undefined }>
  | Readonly<{ do: "read-jobs"; known: QueueHead; removal: QueueRemoval; count: number }>
  | Readonly<{ do: "rerun-jobs"; addresses: readonly string[]; runs: readonly number[]; seen: FailedRead }>
  | Readonly<{ do: "record-flakes"; head: string; candidates: readonly FlakeCandidate[]; then: QueueStep }>
  | Readonly<{ do: "ask-arm-bot"; record: QueueHead; because: string }>
  | Readonly<{ do: "hold"; record: QueueHead; count: number; then: AfterHold }>
);

/**
 * What the board has found, fed to {@link queueStep}: a watch, with the record the entry holds; then the answer to the step before it. `why` and `refused` are null when the code host did what was asked, else why it did not; `runs` is null when the
 * runs could not be asked for, and a run the host would not say anything of is null among them; `names` is null when the run behind the removal could not be read. `now` is the caller's clock, read after the step, so the machine reads none.
 */
export type QueueEvent =
  | Readonly<{ on: "watch"; known: QueueHead | undefined }>
  | Readonly<{ on: "released"; record: QueueHead; why: string | null }>
  | Readonly<{ on: "runs"; known: QueueHead & { retry: QueueRetry }; runs: readonly (CiRun | null)[] | null; now: number }>
  | Readonly<{ on: "failure"; seen: FailedRead }>
  | Readonly<{ on: "jobs"; known: QueueHead; count: number; names: readonly string[] | null }>
  | Readonly<{ on: "rerun-jobs"; seen: FailedRead; runs: readonly number[]; refused: string | null; now: number }>
  | Readonly<{ on: "flakes-written"; then: QueueStep }>
  | Readonly<{ on: "armed"; record: QueueHead; because: string; refused: string | null; now: number }>
  | Readonly<{ on: "held"; record: QueueHead; count: number; then: AfterHold; why: string | null }>;

type Step<Kind extends QueueStep["do"]> = Extract<QueueStep, { do: Kind }>;
type On<Kind extends QueueEvent["on"]> = Extract<QueueEvent, { on: Kind }>;

const isFailedChecks = ({ reason }: QueueRemoval): boolean => FAILED_CHECKS.test(reason);

/** The removals for failed checks since the head last moved. PURE. */
const failedCount = (queue: PullQueue): number => queue.removals.filter(isFailedChecks).length;

/** The head and the queue of a pull request the watch read both of. */
const headOf = (pull: QueuePull): string => pull.read.head!;
const queueOf = (pull: QueuePull): PullQueue => pull.read.queue!;

/** The answer that holds `record`, with what the log says. PURE. */
const answer = (record: QueueHead | undefined, say: readonly string[] = [], round?: QueueRound): Step<"answer"> => ({ do: "answer", record, ...(say.length === 0 ? {} : { say }), ...(round === undefined ? {} : { round }) });

/** `step` with `lines` said before it. PURE. */
const sayingFirst = (lines: readonly string[], step: QueueStep): QueueStep => (lines.length === 0 ? step : { ...step, say: [...lines, ...(step.say ?? [])] });

/** The start of the card's line for a pull request the queue removed for the jobs `names` (A11-371). PURE. */
const ejectedNote = (names: readonly string[]): string => `ejected from the merge queue: ${names.join(", ")}`;

/** Whether a round was started at the record's head: a record written before A11-295 is a round when it says so and names its jobs. PURE. */
const startedRound = (record: QueueHead): boolean => record.roundStarted === true || (record.step === "round" && record.jobs !== undefined);

/** Whether the record only names a removal for another reason: it has no failed job, so no round was ever owed for it. PURE. */
const isNamedOnly = (record: QueueHead): boolean => record.step === "named" && record.jobs === undefined;

// --- Putting a pull request back in the queue (A11-295) ---

// --- The hold from the arm bot (A11-264) ---

/** What follows the hold, with the record it left. PURE. */
const afterHold = (pull: QueuePull, record: QueueHead, then: AfterHold): QueueStep => ("repeated" in then ? repeatedRest(pull, then.repeated, record) : answer(record, [], then.round));

// --- A removal for failed checks ---

/** The names of the failed jobs a removal's round is about. PURE. */
const namesOf = ({ jobs }: FailedRead): string[] => jobs.map(({ job }) => job.name);

/** The reasons the infrastructure failed the jobs, joined. PURE. */
const reasonsOf = (jobs: readonly ReadJob[]): string => [...new Set(jobs.map(({ check }) => check.infrastructure))].join(" and ");

/** Whether a rerun of the merge group's jobs could be made and judged: the run names a failed job, the code host can read a run's conclusion, and the removal is not the one that holds the pull request. PURE. */
const canRetry = (pull: QueuePull, failure: QueueFailure, count: number): boolean => failure.jobs.length > 0 && pull.canReadRuns && count < HOLD_AFTER;

// --- The end of the rerun (A11-371) ---

// --- The other removals ---

// --- A removal at a head already answered ---

/** Whether the card shows nothing for a record: it is no round, and its line was cleared when the pull request went back in the queue. PURE. */
const showsNothing = (record: QueueHead): boolean => record.note === undefined && record.step !== "round";

/** The jobs of the newest removal's run, for the hold, or the ones already known when the code host cannot say. PURE. */
const onJobs = (pull: QueuePull, { known, count, names }: On<"jobs">): QueueStep =>
  holdStep(pull, { ...known, jobs: names ?? known.jobs ?? [] }, count, { repeated: known });

/** `record` as it is below the limit, and held from the arm bot at it: then what follows the hold. PURE. */
function holdStep(pull: QueuePull, record: QueueHead, count: number, then: AfterHold): QueueStep {
  return count < HOLD_AFTER ? afterHold(pull, record, then) : { do: "hold", record, count, then };
}

/**
 * The rest of a removal at a head the board answered with a round, once it is counted (`record`): the pull request goes back in the queue when the round ends (the head unmoved, the pull request out of the queue), and again after each removal that follows, until the re-arms
 * are spent or the hold stops them. PURE.
 */
function repeatedRest(pull: QueuePull, known: QueueHead, record: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const count = failedCount(queue);
  const newest = queue.removals.at(-1)!;
  if (!isFailedChecks(newest)) return namedIfSilent(pull, record, newest);
  if (!startedRound(known) || !pull.roundOver) return answer(record);
  const marked: QueueHead = { ...record, roundStarted: true };
  if (record.roundEnded !== true) return rearmStep(pull, marked, "its round ended with no push and it is still out of the queue");
  if (count <= known.removals && record.refused === undefined) return answer(record);
  return rearmStep(pull, marked, count > known.removals ? "it was removed again after its round" : STILL_OUT);
}

/**
 * The answer to a removal for another reason (a conflict, a person) at a head already answered, once it is counted and held: `record`, and when it shows nothing, since the pull request went back in the queue, the card names the removal and the log says it, the rest of the
 * record standing, so the pull request never sits out of the queue with no reason shown (A11-437). PURE.
 */
function namedIfSilent(pull: QueuePull, record: QueueHead, removal: QueueRemoval): QueueStep {
  if (!showsNothing(record)) return answer(record);
  const note = namedNote(removal);
  return answer({ ...record, note }, [`${note} (${pull.url})`]);
}

/**
 * Put the pull request back in the queue, for `because` (A11-295). The arm bot is asked once and counted ({@link MAX_REARMS} for a head); it re-reads the pull request itself and arms it only when it is approved and held by nobody. What is NOT asked is said, in the log and on the
 * card, with why: the pull request is held from the arm bot, not approved at this head, conflicts, was armed {@link MAX_REARMS} times at this head already, or the code host cannot ask. For a record of a head a round was started at, this is also the end of that round
 * (`roundEnded`). PURE.
 */
function rearmStep(pull: QueuePull, record: QueueHead, because: string): QueueStep {
  const blocked = noArmBecause(pull, record);
  if (blocked === null) return { do: "ask-arm-bot", record, because };
  const rest = withoutKeys(record, "refused");
  const note = `removed from the merge queue: ${because}; not armed again: ${blocked}`;
  const kept = record.step === "held" && record.note !== undefined ? record.note : note;
  return answer({ ...rest, step: record.step === "held" ? "held" : "named", ...(startedRound(record) ? { roundEnded: true } : {}), note: kept }, [`${pull.url} was ${note}`]);
}

// --- A watch ---

/**
 * THE TRANSITION OF A PULL REQUEST'S REMOVALS FROM THE MERGE QUEUE (A11-264, A11-295, A11-371). `pull` is the pull request as the watch read it; `event` is the watch, with the record the entry holds, or the answer to the step before. The step says what to do next, and a step
 * that is not `answer` is answered by the next event. PURE: it reads no file, network or clock.
 */
export function queueStep(pull: QueuePull, event: QueueEvent): QueueStep {
  switch (event.on) {
    case "watch": return onQueueWatch(pull, event.known);
    case "released": return onReleased(pull, event);
    case "runs": return onRuns(pull, event);
    case "failure": return onFailure(pull, event.seen);
    case "jobs": return onJobs(pull, event);
    case "rerun-jobs": return onRerunJobs(pull, event);
    case "flakes-written": return event.then;
    case "armed": return onArmed(pull, event);
    case "held": return onHeld(pull, event);
  }
}

/** A watch of the pull request: a host that does not say (no head, or no timeline) keeps the record; a head the pull request moved off has its hold lifted first. PURE. */
function onQueueWatch(pull: QueuePull, known: QueueHead | undefined): QueueStep {
  const { head, queue } = pull.read;
  if (head === null || queue === undefined) return answer(known);
  if (known === undefined || known.head === head) return atHead(pull, known);
  return known.held === true ? { do: "release", record: known } : atHead(pull, undefined);
}

/**
 * A watch of `pull` at a head the record `known` is for, or with no record: a queued pull request the board put back says so no more; one never removed may be owed its first ask (HEY-56); else the newest removal is answered. A removal that follows that ask
 * is answered as a first removal is. PURE.
 */
function atHead(pull: QueuePull, known: QueueHead | undefined): QueueStep {
  const queue = queueOf(pull);
  const newest = queue.removals.at(-1);
  // A pull request the board put back in the queue is in it: the card stops saying it was asked to be (the re-arms stay counted for the head).
  const requeued = queue.queued && (known?.step === "rearmed" || known?.step === "retrying");
  if (requeued) return answer(withoutNote(known));
  if (queue.queued) return answer(known);
  if (newest === undefined) return onNeverRemoved(pull, known);
  return onRemoved(pull, known?.step === "asked" ? undefined : known, newest);
}

/** The `newest` removal of `pull`, as a first one or as a repeat of what `known` holds. A head that was only named for another reason (no round, no failed job) is still owed the round a removal for failed checks gets. PURE. */
function onRemoved(pull: QueuePull, known: QueueHead | undefined, newest: QueueRemoval): QueueStep {
  const named = known !== undefined && isNamedOnly(known) && isFailedChecks(newest) ? known : undefined;
  const current = named === undefined ? known : undefined;
  if (current?.step === "retrying") return onRetrying(pull, current);
  if (current !== undefined) return onRepeated(pull, current);
  const count = failedCount(queueOf(pull));
  return isFailedChecks(newest) ? { do: "read-failure", removal: newest, count, prior: named?.retried === true ? named : undefined } : answerOther(pull, newest, count);
}

/** Whether `known`, the record of a head nothing was removed at, leaves the arm bot still to be asked: there is none, or the ask it holds was refused. PURE. */
const isFirstAskOwed = (known: QueueHead | undefined): boolean => known === undefined || (known.step === "asked" && known.armAskedAt === undefined);

/**
 * A watch of `pull`, which is out of the queue and was never removed from it since its head last moved (HEY-56): the arm bot is asked once for the head when the watch has found it approved, green and unarmed for too long
 * (`unarmedSince`), and again only while the ask `known` holds is refused. It is no re-arm, so it counts toward no {@link MAX_REARMS}. PURE.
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
 */
function onRepeated(pull: QueuePull, known: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const newest = queue.removals.at(-1)!;
  const count = failedCount(queue);
  if (known.step === "rearmed" && !startedRound(known)) {
    if (!isFailedChecks(newest)) return namedIfSilent(pull, known, newest);
    if (count > known.removals) return { do: "read-failure", removal: newest, count, prior: known };
    return known.refused === undefined ? answer(known) : rearmStep(pull, known, STILL_OUT);
  }
  if (count < HOLD_AFTER) return repeatedRest(pull, known, known.removals === count ? known : { ...known, removals: count });
  if (known.held === true && known.removals === count) return repeatedRest(pull, known, known);
  if (known.removals === count) return holdStep(pull, known, count, { repeated: known });
  return isFailedChecks(newest) ? { do: "read-jobs", known, removal: newest, count } : holdStep(pull, { ...known, jobs: known.jobs ?? [] }, count, { repeated: known });
}

/** The answer to the newest removal of a pull request when it is not one for failed checks: a conflict starts a round, any other reason is named on the card and starts none; `retried` says the head's rerun was made already (A11-371). PURE. */
function answerOther(pull: QueuePull, removal: QueueRemoval, count: number, retried: Pick<QueueHead, "retried"> = {}): QueueStep {
  const head = headOf(pull);
  if (CONFLICT.test(removal.reason)) return holdStep(pull, { head, step: "round", removals: count, ...retried }, count, { round: { kind: "conflict", removal } });
  const note = namedNote(removal);
  return sayingFirst([`${note} (${pull.url})`], holdStep(pull, { head, step: "named", removals: count, note, ...retried }, count, {}));
}

/** A record that says `retrying`, at a watch: the runs are read unless the pull request was removed again meanwhile (someone armed it by hand), or for another reason, which goes to the run. PURE. */
function onRetrying(pull: QueuePull, known: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const { retry } = known;
  if (retry === undefined || failedCount(queue) > known.removals || !isFailedChecks(queue.removals.at(-1)!)) return toTheRun(pull, known);
  return { do: "read-runs", known: { ...known, retry } };
}

/** The newest removal sent to the run (A11-371): a removal for failed checks is answered as a first one is, with the record of the rerun; any other is answered as such, with the rerun spent for this head. PURE. */
function toTheRun(pull: QueuePull, known: QueueHead): QueueStep {
  const queue = queueOf(pull);
  const newest = queue.removals.at(-1)!;
  const count = failedCount(queue);
  return isFailedChecks(newest) ? { do: "read-failure", removal: newest, count, prior: known } : answerOther(pull, newest, count, { retried: true });
}

/**
 * THE END OF THE RERUN (A11-371). Passed: each failed test is written to the flake log, and the arm bot is asked to arm the pull request again, once for the head. Failed, or still not concluded {@link RETRY_WAIT_MS} after the rerun: the round starts, with the failing test quoted.
 * Still running: the record stays, and its card line says it is retrying. PURE.
 */
function onRuns(pull: QueuePull, { known, runs, now }: On<"runs">): QueueStep {
  const { retry } = known;
  const names = known.jobs ?? [];
  const verdict = rerunVerdict(retry.at, runs, now);
  if (verdict === "failed") return sayingFirst([`${ejectedNote(names)}: the rerun did not pass (${pull.url})`], toTheRun(pull, known));
  if (verdict === "waiting") {
    if (now - retry.at < RETRY_WAIT_MS) return answer(known);
    return sayingFirst([`${ejectedNote(names)}: the rerun had not concluded ${RETRY_WAIT_MS / 60_000} minutes after it was made (${pull.url})`], toTheRun(pull, known));
  }
  const rest = withoutKeys(known, "retry", "note");
  return { do: "record-flakes", head: known.head, candidates: retry.candidates, then: rearmStep(pull, { ...rest, step: "rearmed", rerunPassed: true }, `${names.join(", ")} passed on rerun`) };
}

/** The rerun the code host took, which the board waits on with the tests that failed, for the flake log; or refused, which is said, and the round starts. PURE. */
function onRerunJobs(pull: QueuePull, { seen, runs, refused, now }: On<"rerun-jobs">): QueueStep {
  if (refused !== null) return sayingFirst([`the failed jobs of the merge group behind ${pull.url} could not be rerun (${refused}): a round is started`], roundStep(pull, seen));
  const { count, prior, jobs } = seen;
  const names = namesOf(seen);
  const candidates = jobs.filter(({ check }) => check.infrastructure === null).map(({ job, check }) => ({ test: failedTestOf(check), check: job.name, run: job.detailsUrl }));
  const note = `${ejectedNote(names)}, retrying`;
  const record: QueueHead = { head: headOf(pull), step: "retrying", removals: count, jobs: names, retried: true, ...carriedFrom(prior), retry: { at: now, runs, candidates }, note };
  return answer(record, [`${note} (${pull.url}): the failed jobs of its merge group were rerun before a worker is asked`]);
}

/** The round for a removal after a failed `merge_group` run, held at the {@link HOLD_AFTER}th. A removal the board already reran the jobs of is on the card as sent to the run, so a pull request that is approved and out of the queue is never shown as idle (A11-371). PURE. */
function roundStep(pull: QueuePull, seen: FailedRead): QueueStep {
  const { count, prior } = seen;
  const names = namesOf(seen);
  const sent = prior?.retried === true ? { note: `${ejectedNote(names)}, sent to the run` } : {};
  const record: QueueHead = { head: headOf(pull), step: "round", removals: count, jobs: names, roundStarted: true, ...carriedFrom(prior), ...sent };
  return holdStep(pull, record, count, { round: { kind: "fix", seen, rearms: prior?.rearms ?? 0, willRearm: pull.canRearm && count < HOLD_AFTER } });
}

/**
 * The answer to the newest removal of a pull request after a failed `merge_group` run, once its run and logs are read. When every failed job failed for an infrastructure reason (before the code ran) the pull request is put back in the queue, with no round, up to
 * {@link MAX_REARMS} times for a head and never at the removal that holds it. Otherwise the jobs are rerun once before any worker is asked (A11-371), or a round is started with the jobs' error lines: the third removal at a head is that round, whatever failed. A code host that
 * cannot ask the arm bot names an infrastructure removal for a person, as before. PURE.
 */
function onFailure(pull: QueuePull, seen: FailedRead): QueueStep {
  const { count, prior, jobs } = seen;
  const names = namesOf(seen);
  const own = jobs.filter(({ check }) => check.infrastructure === null);
  const infrastructure = jobs.filter(({ check }) => check.infrastructure !== null);
  if (own.length === 0 && infrastructure.length > 0) {
    const because = `${names.join(", ")} failed for an infrastructure reason (${reasonsOf(infrastructure)})`;
    if (!pull.canRearm) {
      const note = `removed from the merge queue: ${because}`;
      return sayingFirst([`${note} (${pull.url})`], holdStep(pull, { head: headOf(pull), step: "named", removals: count, jobs: names, note }, count, {}));
    }
    if (count < HOLD_AFTER && (prior?.rearms ?? 0) < MAX_REARMS) return rearmStep(pull, { head: headOf(pull), step: "rearmed", removals: count, jobs: names, ...carriedFrom(prior) }, because);
  }
  return own.length > 0 && prior?.retried !== true ? retryOrRound(pull, seen) : roundStep(pull, seen);
}

/**
 * THE RERUN OF A MERGE GROUP'S FAILED JOBS, made once for a head before any worker is asked (A11-371), or the round as before when the jobs are not rerun: the code host cannot read a run's conclusion, so a rerun could not be judged; the run behind the removal could not be read
 * or names no job; the removal is the {@link HOLD_AFTER}th; or the arm bot would not be asked once the jobs pass (the pull request is not approved at its head, conflicts, is held or has used its re-arms), which is said. PURE.
 */
function retryOrRound(pull: QueuePull, seen: FailedRead): QueueStep {
  const { failure, count, prior } = seen;
  if (failure === null || !canRetry(pull, failure, count)) return roundStep(pull, seen);
  const blocked = noArmBecause(pull, { head: headOf(pull), step: "rearmed", removals: count, ...carriedFrom(prior) });
  if (blocked !== null) return sayingFirst([`the failed jobs of the merge group behind ${pull.url} are not rerun: ${blocked}`], roundStep(pull, seen));
  const addresses = failure.jobs.map(({ detailsUrl }) => detailsUrl);
  const runs = addresses.map(runIdOf).filter((id): id is number => id !== null);
  if (runs.length !== addresses.length) return roundStep(pull, seen);
  return { do: "rerun-jobs", addresses, runs: [...new Set(runs)], seen };
}

/** The hold of a head the pull request moved off: lifted, and the watch goes on as at a head never answered; or kept, with the card saying why, so the next watch asks again (the label must not stay on a head nobody removed from the queue). PURE. */
function onReleased(pull: QueuePull, { record, why }: On<"released">): QueueStep {
  if (why === null) return sayingFirst([`${pull.url} has a new head, so the hold from the merge queue is lifted`], atHead(pull, undefined));
  const stuck: QueueHead = { ...record, note: removedNote(record.removals, record.jobs ?? [], `the hold could not be lifted after the push (${why})`) };
  return answer(stuck, [`${pull.url} has a new head, but the hold from the merge queue could not be lifted (${why}); the next watch asks again`]);
}

/** The record of a pull request removed `count` times: the hold put on, or the card saying why it could not be, which the next watch asks again. PURE. */
function onHeld(pull: QueuePull, { record, count, then, why }: On<"held">): QueueStep {
  const said = why !== null ? [`${pull.url} was removed from the merge queue ${count} times with no push between, and could not be held from the arm bot (${why}); the next watch asks again`]
    : record.held === true ? [] : [`${pull.url} was removed from the merge queue ${count} times with no push between: held from the arm bot until its head changes`];
  const held: QueueHead = { ...record, step: "held", removals: count, held: why === null, note: removedNote(count, record.jobs ?? [], why === null ? undefined : `could not be held from the queue (${why})`) };
  return sayingFirst(said, afterHold(pull, held, then));
}

/** The answer to the `event` of an ask of the arm bot about `pull`, taken or refused: the first ask of a head nothing was removed at, or a re-arm after a removal. PURE. */
function onArmed(pull: QueuePull, event: On<"armed">): QueueStep {
  return event.record.step === "asked" ? onFirstAsk(pull, event) : onRearmed(pull, event);
}

/**
 * The first ask of a head (HEY-56), for the pull request at `url`: the `record` keeps when it was made (`now`), which the wait on a person counts from, and the log says `because`. An ask `refused` by the code host is kept with no time, made again by the next
 * watch, and said again only when the reason changed. PURE.
 */
function onFirstAsk({ url }: QueuePull, { record, because, refused, now }: On<"armed">): QueueStep {
  const { refused: earlier, ...rest } = record;
  if (refused === null) return answer({ ...rest, armAskedAt: now }, [`${url} was asked to be armed: ${because}`]);
  return answer({ ...rest, refused }, earlier === refused ? [] : [`${url} could not be asked to be armed (${refused}), asked again next watch`]);
}

/** The `record` once the arm bot was asked to arm the removed `pull` again, for `because`, or the ask was `refused`: a refused ask is kept and made again by the next watch, and said again only when the reason changed. PURE. */
function onRearmed(pull: QueuePull, { record, because, refused }: On<"armed">): QueueStep {
  const { refused: earlier, ...rest } = record;
  if (refused !== null) {
    const note = `removed from the merge queue: ${because}; the arm bot could not be asked to arm it again (${refused}), asked again next watch`;
    return answer({ ...rest, step: "rearmed", refused, note }, earlier === refused ? [] : [`${pull.url} was ${note}`]);
  }
  const rearms = (record.rearms ?? 0) + 1;
  const note = `removed from the merge queue: ${because}; the arm bot was asked to arm it again (${rearms} of ${MAX_REARMS})`;
  return answer({ ...rest, step: "rearmed", rearms, ...(startedRound(record) ? { roundEnded: true } : {}), note }, [`${pull.url} was ${note}`]);
}

// The settle states (A11-173, A11-179): step 3 of 3

