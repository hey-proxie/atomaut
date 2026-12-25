// @ts-check
/**
 * What the board does about a removal from the merge queue is decided by queueStep in pr-state-machine.ts, which reads nothing; this module makes the reads, reruns, arm bot asks and label calls that queueStep names.
 */
import { isRollUpCheck } from "../../ci/newest-check-run.ts";
import type { CiRun, PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailure, QueueFailureJob } from "../../plugins/contracts/code-host.types.ts";
import { isPastNotMergingMinutes, NOT_ARMED_WHY } from "../board-view/not-merging.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { failedTestOf } from "../pr-state-machine/failure-words.ts";
import { infrastructureCause, QUOTED_LINES, readCheck, registryCause } from "../pool-checks/pool-checks.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { FailedRead, QueueEvent, QueuePull, QueueRound, QueueStep, ReadJob } from "../pr-state-machine/pr-state-machine.ts";
import { queueStep } from "../pr-state-machine/pr-state-machine.ts";
import { holdNoteOf } from "../merge-holds/person.ts";
import { accountNameOf } from "../reviewer-port/reviewer-port.ts";
import { isHeld } from "../merge-holds/store.ts";
import { isRefusalNote, stackMergeRequestOf } from "../stacked-pulls/stack-merge.ts";
import { conflictLine } from "../worker-files/worker-files.ts";
import { queueRegenerationWords } from "../generated-files/conflict-words.ts";
import { generatedOf } from "../generated-files/read.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { timeOf } from "../../lib/time-of.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { Generated } from "../generated-files/declared.types.ts";
export { HOLD_AFTER, MAX_REARMS } from "../pr-state-machine/pr-state-machine.ts";


/** The step of a job that GitHub runs to bring a runner up: a job that failed there never ran the code. */
const SET_UP_JOB = "Set up job";

/** A pull request the watch read open. */
type Pull = Readonly<{ url: string; read: PullFeedback }>;

/** What a pass over one pull request's removals found: the lines of a fix round or of a conflict round, if one is due, and the record the entry should hold for it (none: drop what it held). */
type PullAnswer = Readonly<{ feedback?: string; conflict?: string; record?: QueueHead }>;

type Gathered = { feedback: string[]; conflict: string[]; heads: Record<string, QueueHead>; withoutRound: Record<string, QueueHead> };

/** What a pass over a run's removals found. */
export type QueueAnswer = Readonly<{
  /** The failed `merge_group` runs for the round that answers them, or null: red checks, in kind, so an unwatched run at its round cap is handed to a person with them. */
  feedback: string | null;
  /** The conflicts the queue removed pull requests for, for the round that answers them, or null: conflicts, in kind, so a round is queued only where one is left. */
  conflict: string | null;
  /** Everything the board has answered, for the pull requests still open, with this pass's answers added: the whole record, as the entry should hold it. */
  heads: Readonly<Record<string, QueueHead>>;
  /** The same without the answers that are a round: what is recorded when no round is queued, so a removal whose round did not start is answered again. */
  withoutRound: Readonly<Record<string, QueueHead>>;
}>;

/** What the code host answers a hold or a release of a pull request: whether the label is now as asked. */
type HoldCall = (holdFromQueue: NonNullable<PoolContext["codeHost"]["holdFromQueue"]>) => Promise<boolean>;

/**
 * Why the pull request could not be held from the arm bot, or null once it is.
 * @param ctx the pool's context, with the code host
 * @param url the address of the pull request
 */
const holdRefusal = (ctx: PoolContext, url: string): Promise<string | null> => refusalOf(ctx, (holdFromQueue) => holdFromQueue(url, true), "the label is still off");

/**
 * Ask the code host to change the pull request's hold. Returns why it could not, or null once the label is as asked: a refusal is the board's to say, never a throw.
 * @param ctx the pool's context, with the code host
 * @param call the code host's call that sets the hold
 * @param stillSo what is said when the label is not as asked
 */
async function refusalOf(ctx: PoolContext, call: HoldCall, stillSo: string): Promise<string | null> {
  const { holdFromQueue } = ctx.codeHost;
  if (holdFromQueue === undefined) return "the code host cannot hold a pull request";
  const asked = await attemptAsync(() => call(holdFromQueue));
  if (!asked.ok) return messageOf(asked.error);
  return asked.value ? null : stillSo;
}

/**
 * Why the pull request's hold could not be lifted, or null once it is.
 * @param ctx the pool's context, with the code host
 * @param url the address of the pull request
 */
const releaseRefusal = (ctx: PoolContext, url: string): Promise<string | null> => refusalOf(ctx, (holdFromQueue) => holdFromQueue(url, false), "the label is still on");

/**
 * Whether the code host can ask the arm bot to arm a pull request (`auto-arm.yml`'s `arm-approved`, the dispatch the stack merge uses): the arm bot re-reads the pull request and arms it only when it is approved, open and held by nobody.
 * @param ctx the pool's context, with the code host
 */
const canAskArmBot = (ctx: PoolContext): boolean => ctx.codeHost.requestStackMerge !== undefined;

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
const roundIsOver = (entry: Entry): boolean => entry.handedBack === undefined && entry.outcome?.kind !== "needs-human";

/**
 * The open `pull` of the run `entry` as the machine reads it, over `ctx`'s code host: its address `url`, its `read`, and what the board itself knows of it.
 * @param ctx the pool's context, with the code host
 * @param entry the run the pull request is in
 * @param pull the open pull request
 */
const queuePullOf = (ctx: PoolContext, entry: Entry, pull: Pull): QueuePull => {
  const unarmedSince = unarmedSinceOf(ctx, entry, pull);
  const { url } = pull;
  const read = withoutOwnDequeues(ctx, pull.read);
  return { url, read, now: ctx.now(), canRearm: canAskArmBot(ctx), canReadRuns: ctx.codeHost.readCiRun !== undefined, roundOver: roundIsOver(entry), ...(unarmedSince === undefined ? {} : { unarmedSince }) };
};

/** `read` without the dequeues of the board's own account on `ctx`, which are its holds and nobody's removal (HEY-371), as a person's hold reads them. */
function withoutOwnDequeues(ctx: PoolContext, read: Pull["read"]): Pull["read"] {
  const own = ctx.ownLogin?.value ?? null;
  if (read.queue === undefined || own === null) return read;
  const removals = read.queue.removals.filter(({ reason, actor }) => reason !== "manual" || actor === null || accountNameOf(actor) !== accountNameOf(own));
  return { ...read, queue: { ...read.queue, removals } };
}

/**
 * Since when the run `entry` has had the pull request at `url` approved, green and unarmed, at the head its `read` is of, where `ctx`'s board may ask the arm bot to arm it first (HEY-56), else undefined. The watch's mark on the head (`markedHeads`)
 * says it is not merging for want of auto-merge alone; time the pull request spent armed does not count toward the minutes. Reads the pool's clock and its cache of merge flows.
 * @param ctx the pool's context, with its clock and merge flows
 * @param entry the run the pull request is in
 * @param pull the open pull request
 * @param pull.url its address
 * @param pull.read what the watch read of it
 */
function unarmedSinceOf(ctx: PoolContext, entry: Entry, { url, read }: Pull): number | undefined {
  const head = entry.pullHeads?.[url];
  if (head?.head !== read.head || head.notMerging !== NOT_ARMED_WHY) return undefined;
  if (isFirstAskBarred(ctx, entry, url)) return undefined;
  const since = head.unarmedSince;
  return since !== undefined && isPastNotMergingMinutes(since, ctx.now()) ? since : undefined;
}

/**
 * Whether the first ask of the pull request at `url` is not to be made although its head reads unarmed: `ctx` never read its repository's merge flow, so neither the flow nor the default branch is known; or the run `entry` notes that GitHub refused its
 * stack merge, which the board does not ask about again at that head (`stackMergeStep`).
 * @param ctx the pool's context, with its merge flows
 * @param entry the run the pull request is in
 * @param url the address of the pull request
 */
function isFirstAskBarred(ctx: PoolContext, entry: Entry, url: string): boolean {
  const repository = stackMergeRequestOf(url)?.repo;
  const flow = repository === undefined ? undefined : ctx.mergeFlows.get(repository)?.flow;
  return !flow || isRefusalNote(entry.retargets?.[url] ?? "");
}

/**
 * Answer the merge queue's removals of a finished run's open pull requests (A11-264): each pull request the queue removed since its head last moved, at a head the board has not answered. A removal for failed checks is briefed with the failing job and step and their error
 * lines from the `merge_group` run; a conflict is briefed as a conflict; any other reason is named on the card. The pull requests that are no longer open, and the heads a pull request has moved off, are dropped from the record, and the hold from the arm bot is lifted for a head that moved.
 * The effects are the reads of the run and the logs, and the label; the record is returned, for the caller to write with the round it queues.
 * The merge queue runs the checks on the result of merging the pull request into its base, so a check that came with another pull request fails only there, and answerChecks never sees it.
 * @param ctx the pool's context, with its code host and settings
 * @param entry the finished run whose removals are answered
 * @param open the open pull requests of the run
 */
export async function answerQueue(ctx: PoolContext, entry: Entry, open: readonly Pull[]): Promise<QueueAnswer> {
  let gathered: Gathered = { feedback: [], conflict: [], heads: {}, withoutRound: {} };
  for (const pull of open) {
    const answer = await answerPull(ctx, entry, { pull, kept: entry.queueHeads?.[pull.url] });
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
    withoutRound: { ...gathered.withoutRound, ...(answer.feedback !== undefined || answer.conflict !== undefined ? {} : asRecord) },
  };
}

/**
 * The answer for one open pull request, given the record the entry has `kept` for it: the machine's steps, made one after the other until it answers, each step's lines logged first. A held one is not answered (HEY-305): nothing is asked of the arm bot, so none of its counts is spent, and no round is started for a removal somebody made on purpose.
 * @param ctx the pool's context, with its settings and code host
 * @param entry the finished run the pull request is in
 * @param target the open pull request, and the record the entry holds for it, if any
 * @param target.pull the open pull request
 * @param target.kept the record the entry holds for the pull request, if any
 */
async function answerPull(ctx: PoolContext, entry: Entry, { pull, kept }: { pull: Pull; kept: QueueHead | undefined }): Promise<PullAnswer> {
  const known = kept?.holding === undefined ? kept : kept.holding.before;
  const note = holdNoteOf(ctx.settings.stateDir, pull.url);
  if (note !== null) return { record: heldRecord(pull, note, known) };
  const seen = queuePullOf(ctx, entry, pull);
  let step = nextQueueStep(entry, seen, { on: "watch", known });
  for (;;) {
    if (step.do === "answer") return { ...briefOf(pull, step.round, generatedOf(ctx, repoOfPull(entry, pull))), record: step.record };
    step = nextQueueStep(entry, seen, await perform(ctx, entry, { url: pull.url, step }));
  }
}

function nextQueueStep(entry: Entry, seen: QueuePull, event: QueueEvent): QueueStep {
  const step = queueStep(seen, event);
  for (const line of step.say ?? []) log(`${entry.ticket.key}: ${line}`);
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
 * @param ctx the pool's context, with its code host and clock
 * @param entry the finished run the pull request is in
 * @param request the address of the pull request, and the step the machine names, which is not an answer
 * @param request.url the address of the pull request
 * @param request.step the step the machine names, which is not an answer
 */
async function perform(ctx: PoolContext, entry: Entry, { url, step }:{ url: string; step: Exclude<QueueStep, { do: "answer" }> }): Promise<QueueEvent> {
  switch (step.do) {
    case "release": return { on: "released", record: step.record, why: await releaseUnlessHeld(ctx, url) };
    case "read-runs": return { on: "runs", known: step.known, runs: await readRuns(ctx, url, step.known.retry.runs), now: ctx.now() };
    case "read-failure": return { on: "failure", seen: await readFailed(ctx, url, step) };
    case "read-jobs": return await readJobsEvent(ctx, url, step);
    case "rerun-jobs": return { on: "rerun-jobs", seen: step.seen, runs: step.runs, refused: await ctx.codeHost.rerunFailedChecks(step.addresses), now: ctx.now() };
    case "record-flakes": return flakesWritten(ctx, entry, { url, step });
    case "ask-arm-bot": return { on: "armed", record: step.record, because: step.because, refused: await armBotRefusal(ctx, url), now: ctx.now() };
    case "hold": return { on: "held", record: step.record, count: step.count, then: step.then, why: await holdRefusal(ctx, url) };
  }
}

async function readJobsEvent(ctx: PoolContext, url: string, step: Extract<QueueStep, { do: "read-jobs" }>): Promise<QueueEvent> {
  const failure = await readFailure(ctx, url, step.removal);
  return { on: "jobs", known: step.known, count: step.count, names: failure === null ? null : jobsToAnswer(failure).map(({ name }) => name) };
}

function flakesWritten(ctx: PoolContext, entry: Entry, { url, step }: { url: string; step: Extract<QueueStep, { do: "record-flakes" }> }): QueueEvent {
  recordFlakes(ctx, entry, { url, step });
  return { on: "flakes-written", then: step.then };
}

/**
 * {@link releaseRefusal} of the pull request at `url` through `ctx`, but with nothing asked while a round or a person holds it (HEY-305): the label stays until the sweep lifts it. A record that cannot be read refuses, so the next watch asks again.
 * @param ctx the pool's context, with the code host
 * @param url the address of the pull request
 */
async function releaseUnlessHeld(ctx: PoolContext, url: string): Promise<string | null> {
  const held = isHeld(ctx.settings.stateDir, url);
  if (held === null) return "the record of held pull requests cannot be read";
  return held ? null : releaseRefusal(ctx, url);
}

/**
 * Write a passed rerun's tests to the flake log, with its run, the head and the pull request: a log that cannot be written is said and does not keep the pull request out of the queue.
 * @param ctx the pool's context, with its flake log and clock
 * @param entry the finished run the pull request is in
 * @param record the pull request and the record-flakes step
 * @param record.url the address of the pull request
 * @param record.step the step, with the head the rerun passed at and the tests that passed on the rerun
 */
function recordFlakes(ctx: PoolContext, entry: Entry, { url, step }: { url: string; step: Extract<QueueStep, { do: "record-flakes" }> }): void {
  const { head, candidates } = step;
  const at = ctx.now();
  const recorded = attempt(() => ctx.flakes.record(candidates.map((candidate) => ({ ...candidate, head, pull: url, at }))));
  if (!recorded.ok) log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(recorded.error)}`);
}

/**
 * The runs a rerun of a merge group's jobs waits on, or null when the pull request's address names no repository to ask.
 * @param ctx the pool's context, with its code host
 * @param url the address of the pull request
 * @param ids the ids of the runs to read
 */
async function readRuns(ctx: PoolContext, url: string, ids: readonly number[]): Promise<(CiRun | null)[] | null> {
  const repo = stackMergeRequestOf(url)?.repo;
  if (repo === undefined) return null;
  const runs: (CiRun | null)[] = [];
  for (const id of ids) runs.push(await readRun(ctx, repo, id));
  return runs;
}

/**
 * One read of a run, or null when the host would not say: a throw is a refusal, never an answer.
 * @param ctx the pool's context, with its code host
 * @param repo the repository the run is in
 * @param id the id of the run
 */
async function readRun(ctx: PoolContext, repo: string, id: number): Promise<CiRun | null> {
  try {
    return (await ctx.codeHost.readCiRun?.(repo, id)) ?? null;
  } catch (err) {
    log(`the run ${id} of ${repo} could not be read: ${messageOf(err)}`);
    return null;
  }
}

/**
 * The failing `merge_group` run behind a removal, or null when the code host cannot say.
 * @param ctx the pool's context, with its code host
 * @param url the address of the pull request
 * @param removal the removal the run is behind
 */
async function readFailure(ctx: PoolContext, url: string, removal: QueueRemoval): Promise<QueueFailure | null> {
  if (removal.groupCommit === null || ctx.codeHost.readQueueFailure === undefined) return null;
  return readFailureAt(ctx, url, removal.groupCommit);
}

async function readFailureAt(ctx: PoolContext, url: string, groupCommit: string): Promise<QueueFailure | null> {
  try {
    return (await ctx.codeHost.readQueueFailure?.(url, groupCommit)) ?? null;
  } catch (err) {
    log(`the merge_group run behind the removal of ${url} could not be read: ${messageOf(err)}`);
    return null;
  }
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
 * @param ctx the pool's context, with its code host
 * @param url the address of the pull request
 * @param step the read-failure step, with the removal and its counts
 * @param step.removal the removal the run is behind
 * @param step.count the removals for failed checks at the head
 * @param step.prior the record of the round the board made before, if any
 */
export async function readFailed(ctx: PoolContext, url: string, { removal, count, prior }: Pick<Extract<QueueStep, { do: "read-failure" }>, "removal" | "count" | "prior">): Promise<FailedRead> {
  const failure = await readFailure(ctx, url, removal);
  const jobs: ReadJob[] = [];
  for (const job of failure === null ? [] : jobsToAnswer(failure)) jobs.push(await readJob(ctx, job));
  return { removal, count, prior, failure, jobs };
}

/**
 * One failing job of the merge group with its log read, and its cause: a job that failed while the runner was set up never ran the code, whatever its log says. A code host that cannot ask the arm bot has nothing to do for such a removal that a round
 * would not do better, so it keeps the causes it knew before A11-295 (a lost runner, a rate limit, a server error, a network error) and a registry error or a failed setup is the code's, as it was.
 * @param ctx the pool's context, with its code host
 * @param job the failing job of the merge group
 */
async function readJob(ctx: PoolContext, job: QueueFailureJob): Promise<ReadJob> {
  const widened = canAskArmBot(ctx);
  const check = await readCheck(ctx, { name: job.name, detailsUrl: job.detailsUrl }, widened ? queueCause : infrastructureCause);
  return { job, check: widened && check.infrastructure === null && job.step === SET_UP_JOB ? { ...check, infrastructure: "the runner could not set the job up" } : check };
}

/**
 * Ask the arm bot to arm the pull request. Returns why it could not be asked, or null once it was: a refusal is the board's to say, never a throw. A removal the change did not cause would otherwise sit approved out of the queue, since nothing arms the pull request again.
 * @param ctx the pool's context, with its code host
 * @param url the address of the pull request
 */
export async function armBotRefusal(ctx: PoolContext, url: string): Promise<string | null> {
  const asked = await attemptAsync(() => requestArmBot(ctx, url));
  if (!asked.ok) return messageOf(asked.error);
  return asked.value;
}

async function requestArmBot(ctx: PoolContext, url: string): Promise<string | null> {
  const request = stackMergeRequestOf(url);
  if (request === null) return "it is not a GitHub pull request address";
  await ctx.codeHost.requestStackMerge?.(request);
  return null;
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
const repoOfPull = (entry: Entry, pull: Pull): string => openPulls(entry).find(({ url }) => url === pull.url)?.repo ?? "";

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
function failedBrief({ pull, removal, failure, read, history }: { pull: Pull; removal: QueueRemoval; failure: QueueFailure | null; read: Readonly<{ own: readonly ReadJob[]; infrastructure: readonly ReadJob[] }>; history: Readonly<{ rearms: number; willRearm: boolean; earlier?: QueueHead }> }): string {
  const { url, read: feedback } = pull;
  const base = feedback.base ?? "its base branch";
  const run = failure === null ? "" : ` (${failure.runUrl})`;
  const where = `The failure is on the result of merging it with ${base}, not on its own head${feedback.failing.length === 0 ? ", whose checks are green" : ""}.`;
  const beforeTheCodeOnly = read.own.length === 0 && read.infrastructure.length > 0;
  const named = failure === null ? ["Its merge_group run could not be read, so the failing job is not named."]
    : failure.jobs.length === 0 ? ["The run names no failing job."]
      : read.own.length === 0 ? ownJobLines(read.infrastructure) : [...ownJobLines(read.own), ...read.infrastructure.map(infrastructureJobLine)];
  const closing = beforeTheCodeOnly ? beforeTheCode(base, history.rearms) : `Merge ${base} in, reproduce the failure, fix it, and push.`;
  return [`${url} was removed from the merge queue at ${timeOf(removal.at)} because its merge_group run failed${run}. ${where}`, ...rerunLines(history.earlier, read.own), ...named, closing, ...(history.willRearm ? [WHEN_NOTHING_TO_FIX] : [])].join("\n");
}

/**
 * What a round is told of the rerun the board made before it (A11-371), and the test that failed: nothing when the board made none. PURE.
 * @param earlier the record of the round the board made before, if any
 * @param own the failed jobs the code caused
 */
function rerunLines(earlier: QueueHead | undefined, own: readonly ReadJob[]): string[] {
  if (earlier?.retried !== true) return [];
  const said = earlier.rerunPassed === true ? "The board reran the failed jobs once and they passed, so it asked the arm bot to queue the pull request again; the queue removed it again."
    : earlier.step === "retrying" ? "The board reran the failed jobs and they did not pass."
      : "The board reran the failed jobs once before; the queue removed the pull request again.";
  return [said, ...own.map(({ job, check }) => `The failing test in ${job.name}: ${failedTestOf(check)}`)];
}

/**
 * The lines that name the jobs the code failed, with the error lines of their logs: at most {@link QUOTED_LINES} for all of them. PURE.
 * @param own the failed jobs the code caused, with their log reads
 */
function ownJobLines(own: readonly ReadJob[]): string[] {
  const share = Math.max(1, Math.floor(QUOTED_LINES / own.length));
  return own.flatMap(({ job, check }) => {
    const where = job.step === null ? `${job.name} failed` : `${job.name} failed at step "${job.step}"`;
    if (!check.readable) return [`${where}; its log could not be read.`];
    const quoted = check.lines.slice(-share);
    if (quoted.length === 0) return [`${where}; its log names no error.`];
    return [`${where}:`, ...quoted.map((line) => `  ${line}`)];
  });
}
