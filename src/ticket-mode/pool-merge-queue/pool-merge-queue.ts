// @ts-check
/**
 * What the board does about a removal from the merge queue is decided by queueStep in pr-state-machine.ts, which reads nothing; this module makes the reads, reruns, arm bot asks and label calls that queueStep names.
 */
import { isRollUpCheck } from "../../ci/newest-check-run.ts";
import type { RunAsked } from "./pool-merge-queue.types.ts";
import type { CiRun, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure, QueueFailureJob } from "../../plugins/contracts/code-host.types.ts";
import { isPastNotMergingMinutes, NOT_ARMED_WHY } from "../board-view/not-merging.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { failedTestOf } from "../pr-state-machine/failure-words.ts";
import { infrastructureCause, QUOTED_LINES, readCheck, registryCause } from "../pool-checks/pool-checks.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { FailedRead, QueueEvent, QueuePull, QueueRound, QueueStep, ReadJob } from "../pr-state-machine/pr-state-machine.ts";
import { queueStep } from "../pr-state-machine/pr-state-machine.ts";
import { holdNoteOf } from "../merge-holds/person.ts";
import { accountNameOf } from "../reviewer-port/reviewer-port.ts";
import { boardHoldOn } from "../merge-holds/store.ts";
import { isRefusalNote, stackMergeRequestOf } from "../stacked-pulls/stack-merge.ts";
import { armBotRefusal, readRemovalFailure } from "../queue-returns/asks.ts";
import { judgeRemoval, keptReturn, returnToQueue } from "../queue-returns/returns.ts";
import { loadQueueReturns } from "../queue-returns/store.ts";
import { ARM_CONFIRM_MS } from "../pr-state-machine/merge-queue-types.ts";
import { againWords, ownEjection } from "../queue-returns/unstarted.ts";
import type { ReturnOutcome } from "../queue-returns/queue-returns.types.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { conflictLine } from "../worker-files/worker-files.ts";
import { queueRegenerationWords } from "../generated-files/conflict-words.ts";
import { generatedOf } from "../generated-files/read.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import { timeOf } from "../../lib/values/time-of.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { Generated } from "../generated-files/declared.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { AnswerPullInput, FailedBriefInput, FlakesInput, Gathered, HoldCall, Pull, PullAnswer, QueueAnswer, QueueStepInput, ReadFailureStep, ReadJobsStep, UnstartedAnswer } from "./pool-merge-queue.types.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
export { HOLD_AFTER, MAX_REARMS } from "../pr-state-machine/pr-state-machine.ts";


/** The step of a job that GitHub runs to bring a runner up: a job that failed there never ran the code. */
const SET_UP_JOB = "Set up job";


/**
 * Why the pull request could not be held from the arm bot, or null once it is.
 * @param context the pool's context, with the code host
 * @param url the address of the pull request
 */
const holdRefusal = (context: PoolContext, url: string): Promise<string | null> => refusalOf(context, (holdFromQueue) => holdFromQueue(url, true), "the label is still off");

/**
 * Ask the code host to change the pull request's hold. Returns why it could not, or null once the label is as asked: a refusal is the board's to say, never a throw.
 * @param context the pool's context, with the code host
 * @param call the code host's call that sets the hold
 * @param stillSo what is said when the label is not as asked
 */
async function refusalOf(context: PoolContext, call: HoldCall, stillSo: string): Promise<string | null> {
  const { holdFromQueue } = context.codeHost;
  if (holdFromQueue === undefined) return "the code host cannot hold a pull request";
  const asked = await attemptAsync(() => call(holdFromQueue));
  if (!asked.ok) return messageOf(asked.error);
  return asked.value ? null : stillSo;
}

/**
 * Why the pull request's hold could not be lifted, or null once it is.
 * @param context the pool's context, with the code host
 * @param url the address of the pull request
 */
const releaseRefusal = (context: PoolContext, url: string): Promise<string | null> => refusalOf(context, (holdFromQueue) => holdFromQueue(url, false), "the label is still on");

/**
 * Whether the code host can ask the arm bot to arm a pull request (`auto-arm.yml`'s `arm-approved`, the dispatch the stack merge uses): the arm bot re-reads the pull request and arms it only when it is approved, open and held by nobody.
 * @param context the pool's context, with the code host
 */
const canAskArmBot = (context: PoolContext): boolean => context.codeHost.requestStackMerge !== undefined;

/**
 * Why a job's log shows the infrastructure and not the code failing: what any red check shows, and the package registry (A11-295).
 * @param log the text of the job's log
 */
const queueCause = (log: string): string | null => infrastructureCause(log) ?? registryCause(log);

/**
 * The line that names a job that failed for an infrastructure reason in a round that is not about it. PURE.
 * @param read the failed job with its log read
 * @param read.job the job that failed
 * @param read.check its log read, with the infrastructure reason it has, if any
 */
const infrastructureJobLine = ({ job, check }: ReadJob): string =>
  `${job.name} also failed in the merge group for an infrastructure reason (${check.infrastructure}): that is not a fault in your change, so leave it.`;

/**
 * What a round is told when every failed job failed before the code ran and the board is not asking the arm bot to arm the pull request again: how often it did. PURE.
 * @param base the branch the pull request merges into
 * @param rearms how many times the board asked the arm bot to arm it at this head
 */
const beforeTheCode = (base: string, rearms: number): string =>
  `Every job that failed did so before your code ran${rearms === 0 ? "" : `, and the pull request was removed again after the board asked the arm bot to arm it ${rearms} ${rearms === 1 ? "time" : "times"}`}. ` +
  `Read the logs: if something in the change causes it (a version the registry does not list, say), merge ${base} in, fix it, and push.`;

/** The last line of a round for a removal: a round that finds nothing to change ends without a push, and the board then asks the arm bot to arm the pull request again. */
const WHEN_NOTHING_TO_FIX = "If nothing in your change causes it, push nothing and say so: the board asks the arm bot to arm the pull request again.";

/**
 * Whether the round the board started for a removal is over and left the pull request where it was: the run is finished with a worker that is neither waiting on a person's answer (`needs-human`) nor handed back at the round cap (`handedBack`), both of which
 * are a person's to decide and are not the board's to override by arming the pull request. PURE.
 * @param entry the run whose round is asked about
 */
const isRoundOver = (entry: Entry): boolean => entry.handedBack === undefined && entry.outcome?.kind !== "needs-human";

/**
 * The open `pull` of the run `entry` as the machine reads it, over `context`'s code host: its address `url`, its `read`, and what the board itself knows of it.
 * @param context the pool's context, with the code host
 * @param entry the run the pull request is in
 * @param pull the open pull request
 */
const queuePullOf = (context: PoolContext, entry: Entry, pull: Pull): QueuePull => {
  const unarmedSince = unarmedSinceOf(context, entry, pull);
  const { url } = pull;
  const read = withoutReturned(context, url, withoutOwnDequeues(context, pull.read));
  return { url, read, now: context.now(), canRearm: canAskArmBot(context), canReadRuns: context.codeHost.readCiRun !== undefined, roundOver: isRoundOver(entry), ...(unarmedSince === undefined ? {} : { unarmedSince }) };
};

/**
 * `read` without the dequeues of the board's own account on `context`, which are its holds and nobody's removal (HEY-371), as a person's hold reads them.
 * @param context the pool's context, which names the board's own account
 * @param read what the board read of the pull request
 */
function withoutOwnDequeues(context: PoolContext, read: Pull["read"]): Pull["read"] {
  const own = context.ownLogin?.value ?? null;
  if (own === null || read.queue === undefined) return read;
  const removals = read.queue.removals.filter(({ reason, actor }) => reason !== "manual" || actor === null || accountNameOf(actor) !== accountNameOf(own));
  return { ...read, queue: { ...read.queue, removals } };
}

/**
 * `read` without the removal the board put the pull request at `url` back after because GitHub could not start its jobs (HEY-545): it counts toward no limit of this head's asks and removals.
 * @param context the pool's context, with its settings
 * @param url the address of the pull request
 * @param read what the board read of the pull request
 */
function withoutReturned(context: PoolContext, url: string, read: Pull["read"]): Pull["read"] {
  if (read.head === null || read.queue === undefined) return read;
  const kept = attempt(() => loadQueueReturns(context.settings.stateDir)[url]);
  const after = kept.ok && kept.value?.head === read.head ? kept.value.returned?.after : undefined;
  if (after === undefined) return read;
  return { ...read, queue: { ...read.queue, removals: read.queue.removals.filter(({ at }) => at !== after) } };
}

/**
 * Since when the run `entry` has had the pull request at `url` approved, green and unarmed, at the head its `read` is of, where `context`'s board may ask the arm bot to arm it first (HEY-56), else undefined. The watch's mark on the head (`markedHeads`)
 * says it is not merging for want of auto-merge alone; time the pull request spent armed does not count toward the minutes. Reads the pool's clock and its cache of merge flows.
 * @param context the pool's context, with its clock and merge flows
 * @param entry the run the pull request is in
 * @param pull the open pull request
 * @param pull.url its address
 * @param pull.read what the watch read of it
 */
function unarmedSinceOf(context: PoolContext, entry: Entry, { url, read }: Pull): number | undefined {
  const head = entry.pullHeads?.[url];
  if (head?.head !== read.head || head.notMerging !== NOT_ARMED_WHY) return undefined;
  if (isFirstAskBarred(context, entry, url)) return undefined;
  const since = head.unarmedSince;
  return since !== undefined && isPastNotMergingMinutes(since, context.now()) ? since : undefined;
}

/**
 * Whether the first ask of the pull request at `url` is not to be made although its head reads unarmed: `context` never read its repository's merge flow, so neither the flow nor the default branch is known; or the run `entry` notes that GitHub refused its
 * stack merge, which the board does not ask about again at that head (`stackMergeStep`).
 * @param context the pool's context, with its merge flows
 * @param entry the run the pull request is in
 * @param url the address of the pull request
 */
function isFirstAskBarred(context: PoolContext, entry: Entry, url: string): boolean {
  const repository = stackMergeRequestOf(url)?.repo;
  const flow = repository === undefined ? undefined : context.mergeFlows.get(repository)?.flow;
  return !flow || isRefusalNote(entry.retargets?.[url] ?? "");
}

/**
 * Answer the merge queue's removals of a finished run's open pull requests (A11-264): each pull request the queue removed since its head last moved, at a head the board has not answered. A removal for failed checks is briefed with the failing job and step and their error
 * lines from the `merge_group` run; a conflict is briefed as a conflict; any other reason is named on the card. The pull requests that are no longer open, and the heads a pull request has moved off, are dropped from the record, and the hold from the arm bot is lifted for a head that moved.
 * The effects are the reads of the run and the logs, and the label; the record is returned, for the caller to write with the round it queues.
 * The merge queue runs the checks on the result of merging the pull request into its base, so a check that came with another pull request fails only there, and answerChecks never sees it.
 * @param context the pool's context, with its code host and settings
 * @param entry the finished run whose removals are answered
 * @param open the open pull requests of the run
 */
export async function answerQueue(context: PoolContext, entry: Entry, open: readonly Pull[]): Promise<QueueAnswer> {
  let gathered: Gathered = { feedback: [], conflict: [], heads: {}, withoutRound: {} };
  for (const pull of open) {
    const answer = await answerPull(context, entry, { pull, kept: entry.queueHeads?.[pull.url] });
    gathered = addPullAnswer(gathered, pull.url, answer);
  }
  return { feedback: gathered.feedback.length === 0 ? null : gathered.feedback.join("\n"), conflict: gathered.conflict.length === 0 ? null : gathered.conflict.join("\n"), heads: gathered.heads, withoutRound: gathered.withoutRound };
}

function addPullAnswer(gathered: Gathered, url: string, answer: PullAnswer): Gathered {
  if (answer.feedback !== undefined) gathered.feedback.push(answer.feedback);
  if (answer.conflict !== undefined) gathered.conflict.push(answer.conflict);
  const asRecord = answer.record === undefined ? {} : { [url]: answer.record };
  return {
    feedback: gathered.feedback,
    conflict: gathered.conflict,
    heads: { ...gathered.heads, ...asRecord },
    withoutRound: { ...gathered.withoutRound, ...(answer.feedback === undefined && answer.conflict === undefined ? asRecord : {}) },
  };
}

/**
 * The answer for one open pull request, given the record the entry has `kept` for it: the machine's steps, made one after the other until it answers, each step's lines logged first. A held one is not answered (HEY-305): nothing is asked of the arm bot, so none of its counts is spent, and no round is started for a removal somebody made on purpose.
 * @param context the pool's context, with its settings and code host
 * @param entry the finished run the pull request is in
 * @param target the open pull request, and the record the entry holds for it, if any
 * @param target.pull the open pull request
 * @param target.kept the record the entry holds for the pull request, if any
 */
async function answerPull(context: PoolContext, entry: Entry, { pull, kept }: AnswerPullInput): Promise<PullAnswer> {
  const known = kept?.holding === undefined ? kept : kept.holding.before;
  const note = holdNoteOf(context.settings.stateDir, pull.url);
  const unstarted = await answerUnstarted(context, entry, { pull, kept: known, note });
  if (note !== null) return { record: heldRecord(pull, note, known) };
  if (unstarted.answer !== undefined) return unstarted.answer;
  const seen = queuePullOf(context, entry, pull);
  let step = nextQueueStep(entry, seen, { on: "watch", known });
  for (;;) {
    if (step.do === "answer") return { ...briefOf(pull, step.round, generatedOf(context, repositoryOfPull(entry, pull))), record: step.record };
    step = nextQueueStep(entry, seen, await perform(context, entry, { url: pull.url, step: withRead(step, unstarted.read) }));
  }
}

/** `step`, with the run already `read` for its removal, so that one removal is read once. */
function withRead(step: Exclude<QueueStep, { do: "answer" }>, read: UnstartedAnswer["read"]): QueueStepInput["step"] {
  return (step.do === "read-failure" || step.do === "read-jobs") && read?.at === step.removal.at ? { ...step, failure: read.failure } : step;
}

/**
 * Judge the newest removal of `pull` before the machine counts it (HEY-545), and answer it here when GitHub could not start its jobs: it is put back with no round and no rerun, and a second time it is only named. Else `read` is the run that was read, for the machine.
 * A head held from the arm bot that the pull request has moved off is the machine's to release first. A `note` of a hold bars the ask, and the caller's card says it.
 */
async function answerUnstarted(context: PoolContext, entry: Entry, { pull, kept: known, note }: AnswerPullInput & Readonly<{ note: string | null }>): Promise<UnstartedAnswer> {
  const { url, read } = pull;
  const { head, queue } = read;
  const removal = queue === undefined || head === null ? null : ownEjection(queue);
  if (removal === null || (known?.step === "held" && known.head !== head)) return {};
  const kept = keptReturn(context, url, head!);
  if (queue!.queued && kept?.at !== removal.at) return {};
  const judged = await judgeRemoval(context, { url, head: head!, removal }, () => readRemovalFailure(context, url, removal));
  if (judged.entry?.unstarted === undefined) return judged.failure === undefined ? {} : { read: { at: removal.at, failure: judged.failure } };
  const atHead = known?.head === head ? known : undefined;
  const barred = note ?? (atHead?.step === "held" ? "it is held from the arm bot" : undefined);
  const outcome = await returnToQueue({ context, url, read, entry: judged.entry, lead: `${entry.ticket.key}:`, ...(barred === undefined ? {} : { barred }) });
  return { answer: { record: returnedRecord(head!, atHead, stillOut(context, read, outcome)) } };
}

/** `outcome`, or that the ask of it armed nothing: asked long enough ago, and the pull request `read` is still out of the queue and unarmed. It is not asked again, so it is left to a person. */
function stillOut(context: PoolContext, { armed }: Pull["read"], outcome: ReturnOutcome): ReturnOutcome {
  if (outcome.kind !== "asked" || armed !== false || context.now() - outcome.at < ARM_CONFIRM_MS) return outcome;
  return { kind: "waiting", words: outcome.words, why: `the arm bot was asked at ${timeOf(outcome.at)} and it is still out: queue it by hand` };
}

/** The record of a head whose newest removal was for jobs GitHub could not start, by what came of it: the counts of the record `known` stand, since this removal is in none of them. PURE. */
function returnedRecord(head: string, known: QueueHead | undefined, outcome: ReturnOutcome): QueueHead {
  const base: QueueHead = known ?? { head, step: "rearmed", removals: 0 };
  const rest = withoutKeys(base, "note", "refused", "retry", "rearmAskedAt");
  const step = base.step === "held" || base.step === "round" ? base.step : (outcome.kind === "asked" || outcome.kind === "queued" ? "rearmed" : "named");
  if (outcome.kind === "queued") return { ...rest, step };
  return { ...rest, step, note: `removed from the merge queue: ${returnedNote(outcome)}` };
}

/** What the card says after "removed from the merge queue: ". PURE. */
function returnedNote(outcome: Exclude<ReturnOutcome, { kind: "queued" }>): string {
  if (outcome.kind === "again") return againWords(outcome.words);
  return outcome.kind === "asked" ? `${outcome.words}; the arm bot was asked to queue it again` : `${outcome.words}; not queued again: ${outcome.why}`;
}

function nextQueueStep(entry: Entry, seen: QueuePull, event: QueueEvent): QueueStep {
  const step = queueStep(seen, event);
  const says = step.say ?? [];
  for (const line of says) log(`${entry.ticket.key}: ${line}`);
  return step;
}

/**
 * The record that puts the `note` of a hold on the card of the pull request `read`, keeping the one the board had (`before`) for when nothing holds it. PURE.
 * @param pull the open pull request
 * @param pull.read what the watch read of it
 * @param note the reason the pull request is held
 * @param before the record the board had for it, if any
 */
const heldRecord = ({ read }: Pull, note: string, before: QueueHead | undefined): QueueHead =>
  ({ head: read.head ?? "", step: "named", removals: before?.removals ?? 0, note, holding: before === undefined ? {} : { before } });

/**
 * Make what a step names, and return what the code host answered, as the machine's next event. A first removal for a failed job is rerun before a worker is asked, since a single failing test can be a flake.
 * @param context the pool's context, with its code host and clock
 * @param entry the finished run the pull request is in
 * @param request the address of the pull request, and the step the machine names, which is not an answer
 * @param request.url the address of the pull request
 * @param request.step the step the machine names, which is not an answer
 */
async function perform(context: PoolContext, entry: Entry, { url, step }: QueueStepInput): Promise<QueueEvent> {
  switch (step.do) {
    case "release": return { on: "released", record: step.record, why: await releaseUnlessHeld(context, url) };
    case "read-runs": return { on: "runs", known: step.known, runs: await readRuns(context, url, step.known.retry.runs), now: context.now() };
    case "read-failure": return { on: "failure", seen: await readFailed(context, url, step) };
    case "read-jobs": return await readJobsEvent(context, url, step);
    case "rerun-jobs": return { on: "rerun-jobs", seen: step.seen, runs: step.runs, refused: await context.codeHost.rerunFailedChecks(step.addresses), now: context.now() };
    case "record-flakes": return flakesWritten(context, entry, { url, step });
    case "ask-arm-bot": return { on: "armed", record: step.record, because: step.because, refused: await armBotRefusal(context, url), now: context.now() };
    case "hold": return { on: "held", record: step.record, count: step.count, followUp: step.followUp, why: await holdRefusal(context, url) };
  }
}

async function readJobsEvent(context: PoolContext, url: string, step: ReadJobsStep & Readonly<{ failure?: QueueFailure | null }>): Promise<QueueEvent> {
  const failure = step.failure === undefined ? await readRemovalFailure(context, url, step.removal) : step.failure;
  return { on: "jobs", known: step.known, count: step.count, names: failure === null ? null : jobsToAnswer(failure).map(({ name }) => name) };
}

function flakesWritten(context: PoolContext, entry: Entry, { url, step }: FlakesInput): QueueEvent {
  recordFlakes(context, entry, { url, step });
  return { on: "flakes-written", followUp: step.followUp };
}

/**
 * {@link releaseRefusal} of the pull request at `url` through `context`, but with nothing asked while a round or a person holds it (HEY-305): the label stays until the sweep lifts it. A record that cannot be read refuses, so the next watch asks again.
 * @param context the pool's context, with the code host
 * @param url the address of the pull request
 */
async function releaseUnlessHeld(context: PoolContext, url: string): Promise<string | null> {
  const held = boardHoldOn(context.settings.stateDir, url);
  if (isUnreadable(held)) return held.unreadable;
  return held ? null : releaseRefusal(context, url);
}

/**
 * Write a passed rerun's tests to the flake log, with its run, the head and the pull request: a log that cannot be written is said and does not keep the pull request out of the queue.
 * @param context the pool's context, with its flake log and clock
 * @param entry the finished run the pull request is in
 * @param record the pull request and the record-flakes step
 * @param record.url the address of the pull request
 * @param record.step the step, with the head the rerun passed at and the tests that passed on the rerun
 */
function recordFlakes(context: PoolContext, entry: Entry, { url, step }: FlakesInput): void {
  const { head, candidates } = step;
  const at = context.now();
  const recorded = attempt(() => context.flakes.record(candidates.map((candidate) => ({ ...candidate, head, pull: url, at }))));
  if (!recorded.ok) log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(recorded.error)}`);
}

/**
 * The runs a rerun of a merge group's jobs waits on, or null when the pull request's address names no repository to ask.
 * @param context the pool's context, with its code host
 * @param url the address of the pull request
 * @param ids the ids of the runs to read
 */
async function readRuns(context: PoolContext, url: string, ids: readonly number[]): Promise<(CiRun | null)[] | null> {
  const repository = stackMergeRequestOf(url)?.repo;
  if (repository === undefined) return null;
  const runs: (CiRun | null)[] = [];
  for (const id of ids) runs.push(await readRun(context, repository, id));
  return runs;
}

/**
 * One read of a run, or null when the host would not say: a throw is a refusal, never an answer.
 * @param context the pool's context, with its code host
 * @param repository the repository the run is in
 * @param id the id of the run
 */
async function readRun(context: PoolContext, repository: string, id: number): Promise<CiRun | null> {
  const key = `merge-run ${repository} ${id}`;
  try {
    return await answeredRun(context, { repository, id }, key);
  } catch (error) {
    readMissed(context, { key, service: "github", words: `the run ${id} of ${repository} could not be read: ${messageOf(error)}`, undone: "the workflow runs the merge queue waits for are not read" });
    return null;
  }
}

/** The run `id` of `repository`, or null when the host has no such read; the read counted under `key` answered. It asks the code host of `context`. */
async function answeredRun(context: PoolContext, { repository, id }: RunAsked, key: string): Promise<CiRun | null> {
  const run = await context.codeHost.readCiRun?.(repository, id);
  readAnswered(context, key);
  return run ?? null;
}

/**
 * The jobs a round is about: a roll-up `gate` among them reports other jobs' results and names no cause, so the jobs behind it are named in its place. PURE.
 * @param failure the failing run and its jobs
 */
function jobsToAnswer(failure: QueueFailure): readonly QueueFailureJob[] {
  const behind = failure.jobs.filter(({ name }) => !isRollUpCheck(name));
  return behind.length > 0 ? behind : failure.jobs;
}

/**
 * The run behind a removal, and the log of each job a round is about.
 * @param context the pool's context, with its code host
 * @param url the address of the pull request
 * @param step the read-failure step, with the removal and its counts
 * @param step.removal the removal the run is behind
 * @param step.count the removals for failed checks at the head
 * @param step.prior the record of the round the board made before, if any
 */
export async function readFailed(context: PoolContext, url: string, { removal, count, prior, failure: known }: ReadFailureStep): Promise<FailedRead> {
  const failure = known === undefined ? await readRemovalFailure(context, url, removal) : known;
  const jobs: ReadJob[] = [];
  const failedJobs = failure === null ? [] : jobsToAnswer(failure);
  for (const job of failedJobs) jobs.push(await readJob(context, job));
  return { removal, count, prior, failure, jobs };
}

/**
 * One failing job of the merge group with its log read, and its cause: a job GitHub could not start (contract 5.14) is answered by that mark, and no log of it is read; a job that failed while the runner was set up never ran the code, whatever its log says. A code host that cannot ask the arm bot has nothing to do for such a removal that a round
 * would not do better, so it keeps the causes it knew before A11-295 (a lost runner, a rate limit, a server error, a network error) and a registry error or a failed setup is the code's, as it was.
 * @param context the pool's context, with its code host
 * @param job the failing job of the merge group
 */
async function readJob(context: PoolContext, job: QueueFailureJob): Promise<ReadJob> {
  if (job.unstarted !== undefined) return { job, check: { name: job.name, detailsUrl: job.detailsUrl, lines: [], refusals: [], readable: true, infrastructure: "GitHub could not start it" } };
  const isWidened = canAskArmBot(context);
  const check = await readCheck(context, { name: job.name, detailsUrl: job.detailsUrl }, isWidened ? queueCause : infrastructureCause);
  return { job, check: isWidened && check.infrastructure === null && job.step === SET_UP_JOB ? { ...check, infrastructure: "the runner could not set the job up" } : check };
}

/**
 * The lines of the round the machine started for `round` on `pull`, as a fix round or as a conflict round; a conflict round names the `generated` files of the pull request's repository (A11-558). PURE.
 * @param pull the open pull request
 * @param round the round the machine started, if one is due
 * @param generated the files the pull request's repository declares as generated
 */
function briefOf(pull: Pull, round: QueueRound | undefined, generated: readonly Generated[]): Pick<PullAnswer, "feedback" | "conflict"> {
  if (round === undefined) return {};
  if (round.kind === "conflict") return { conflict: conflictBrief(pull, round.removal, generated) };
  const { removal, failure, jobs, prior } = round.seen;
  const read = { own: jobs.filter(({ check }) => check.infrastructure === null), infrastructure: jobs.filter(({ check }) => check.infrastructure !== null) };
  return { feedback: failedBrief({ pull, removal, failure, read, history: { rearms: round.rearms, willRearm: round.willRearm, earlier: prior } }) };
}

/**
 * The clone name of the repository the open `pull` of the run `entry` is in, as the run records it: the key the generated files are kept under; empty when the run does not list it. PURE.
 * @param entry the run the pull request is in
 * @param pull the open pull request
 */
const repositoryOfPull = (entry: Entry, pull: Pull): string => openPulls(entry).find(({ url }) => url === pull.url)?.repo ?? "";

/**
 * The brief of a round for the `removal` of `pull` because it conflicts with its base: the sentence a conflict round is recognised by (`conflictLine`), then why the queue named it, then, where the repository declares `generated` files, how to resolve a conflict in them (A11-558). PURE.
 * @param pull the open pull request
 * @param pull.url its address
 * @param pull.read what the watch read of it
 * @param removal the removal the queue made
 * @param generated the files the pull request's repository declares as generated
 */
function conflictBrief({ url, read }: Pull, removal: QueueRemoval, generated: readonly Generated[]): string {
  const base = read.base ?? "its base branch";
  const regenerate = queueRegenerationWords(generated);
  return [conflictLine(url, read.base), `The merge queue removed it at ${timeOf(removal.at)} because of it (${removal.reason}). Merge ${base} in, resolve the conflict, and push.`, ...(regenerate === null ? [] : [regenerate])].join("\n");
}

/**
 * The brief of a round for a removal after a failed `merge_group` run: what happened, which jobs failed and where, and what to do. PURE.
 * @param brief the open pull request, the removal the queue made, the failing run, the failed jobs, and the rearms
 * @param brief.pull the open pull request
 * @param brief.removal the removal the queue made
 * @param brief.failure the failing run, or null when it could not be read
 * @param brief.read the failed jobs, split into those the code caused and those of the infrastructure
 * @param brief.history the rearms counted, whether the board will ask again, and the round before
 */
function failedBrief({ pull, removal, failure, read, history }: FailedBriefInput): string {
  const { url, read: feedback } = pull;
  const base = feedback.base ?? "its base branch";
  const run = failure === null ? "" : ` (${failure.runUrl})`;
  const where = `The failure is on the result of merging it with ${base}, not on its own head${feedback.failing.length === 0 ? ", whose checks are green" : ""}.`;
  const isBeforeTheCodeOnly = read.own.length === 0 && read.infrastructure.length > 0;
  const named = namedJobLinesOf(failure, read);
  const closing = isBeforeTheCodeOnly ? beforeTheCode(base, history.rearms) : `Merge ${base} in, reproduce the failure, fix it, and push.`;
  return [`${url} was removed from the merge queue at ${timeOf(removal.at)} because its merge_group run failed${run}. ${where}`, ...rerunLines(history.earlier, read.own), ...named, closing, ...(history.willRearm ? [WHEN_NOTHING_TO_FIX] : [])].join("\n");
}

/**
 * The lines that name the failing jobs of a removed pull request's run, or say why they cannot be named.
 * @param failure the failing run, or null when it could not be read
 * @param read the failed jobs, split into those the code caused and those of the infrastructure
 */
function namedJobLinesOf(failure: FailedBriefInput["failure"], read: FailedBriefInput["read"]): string[] {
  if (failure === null) return ["Its merge_group run could not be read, so the failing job is not named."];
  if (failure.jobs.length === 0) return ["The run names no failing job."];
  return read.own.length === 0 ? ownJobLines(read.infrastructure) : [...ownJobLines(read.own), ...read.infrastructure.map(infrastructureJobLine)];
}

/**
 * What a round is told of the rerun the board made before it (A11-371), and the test that failed: nothing when the board made none. PURE.
 * @param earlier the record of the round the board made before, if any
 * @param own the failed jobs the code caused
 */
function rerunLines(earlier: QueueHead | undefined, own: readonly ReadJob[]): string[] {
  if (earlier?.retried !== true) return [];
  const said = earlier.rerunPassed === true ? "The board reran the failed jobs once and they passed, so it asked the arm bot to queue the pull request again; the queue removed it again."
    : (earlier.step === "retrying" ? "The board reran the failed jobs and they did not pass."
      : "The board reran the failed jobs once before; the queue removed the pull request again.");
  return [said, ...own.flatMap(failureLines)];
}

/** The line that says why the failed `job` failed, by what `check` read of its log: its failing test, or what it ended on; none when its log says neither. PURE. */
function failureLines({ job, check }: ReadJob): string[] {
  const { failure } = check;
  if (failure === undefined) return [];
  const said = failure.kind === "test" ? `The failing test in ${job.name}: ${failedTestOf(check)}` : `What ${job.name} ended on: ${failure.text}`;
  return [said];
}

/**
 * The lines that name the jobs the code failed, with the error lines of their logs: at most {@link QUOTED_LINES} for all of them. PURE.
 * @param own the failed jobs the code caused, with their log reads
 */
function ownJobLines(own: readonly ReadJob[]): string[] {
  const share = Math.max(1, Math.floor(QUOTED_LINES / own.length));
  return own.flatMap(({ job, check }) => {
    const where = job.step === null ? `${job.name} failed` : `${job.name} failed at step "${job.step}"`;
    if (!check.readable) return `${where}; its log could not be read.`;
    const quoted = check.lines.slice(-share);
    if (quoted.length === 0) return `${where}; its log names no error.`;
    return [`${where}:`, ...quoted.map((line) => `  ${line}`)];
  });
}
