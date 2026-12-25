import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import { closedOrGone } from "../pool-start/pool-drain.ts";
import { forgetRun, log, runPlace, update } from "../pool/pool-state.ts";
import { find, isLive, type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { budgetStep, holdDue, holdReason, warnPrompt } from "./budget.ts";
import { requeueForCiHold, tellFinishedRun } from "./hold.ts";
import { liveCiSettings, type CiSettings } from "./live-settings.ts";
import { mergedRuns, recordAdvisory, recordBudgetStep, recordClosedRead, recordRuns, runsOf, settledAttempts, type BudgetStepRecord, type TicketCi } from "./store.ts";
import { ticketFiguresOf } from "./total.ts";

/** The sweeps under way, so a slow one is not started a second time beside itself. */
const sweeping = new WeakSet<PoolContext>();

/** What a sweep has said already, by pool, so a code host that cannot be asked is said once and not every three minutes. */
const said = new WeakMap<PoolContext, Set<string>>();

/** How long a finished run's CI is left unread once all of its workflow runs are settled: its pushes are done, and only a new push or a re-run changes what it cost. */
export const FINISHED_READ_MS = 15 * 60_000;

/** How long after its closing read a ticket whose pull requests have all merged or closed is still read while one of its workflow runs is not completed: a run that never reports completed is not asked about for good. GitHub's jobs time out at 6 hours. */
export const CLOSING_READS_MS = 24 * 60 * 60_000;

/** When each ticket's CI was last read IN FULL (every repository everyReadAnswered), by pool: kept in memory, since a restart reading everything once is cheap. A read that failed is not one: the next sweep asks again. */
const lastRead = new WeakMap<PoolContext, Map<string, number>>();

/** When each ticket's CI was last asked for, read or not, by pool: the order the tickets not yet read are tried in, so one that keeps failing does not take the first reads of the others. */
const lastTried = new WeakMap<PoolContext, Map<string, number>>();

/**
 * The most tickets read for the first time in one sweep. Every read is a synchronous `gh` call and a ticket's first holds one for each of its workflow runs, so a board with many tickets would otherwise hold its event loop for all of them at
 * once the first time it sweeps. The tickets over the limit are read by the next sweeps, and a ticket already read since the board started does not count.
 */
export const FIRST_READS_PER_SWEEP = 3;

/** The `owner/name` of each clone the board has resolved, by pool: a clone's remote does not change under a run. */
const resolved = new WeakMap<PoolContext, Map<string, string>>();

/** Whether each repository (`owner/name`) is private, by pool: only an answer the code host gave is kept, so one it could not give is asked again. */
const privacy = new WeakMap<PoolContext, Map<string, boolean>>();

/** What a sweep holds of one run while it acts on the budget: the settings it read, and whether the run is advisory. */
type Spending = Readonly<{ entry: Entry; weighted: number; budget: number; advisory: boolean }>;

/**
 * Whether the board acts on the budget of `entry`, and reads its CI as it goes: a run of its own (not a batch's planning run) with a repository, that is live, or finished with a pull request open.
 * A live run is read as soon as its worker pushes, before a pull request exists, since the pushes that cost the most are a live worker's.
 * @param entry the run on the board
 */
const budgeted = (entry: Entry): boolean =>
  entry.batch === undefined && (entry.repos?.length ?? 0) > 0 && (isLive(entry) || (entry.phase === "finished" && openPulls(entry).length > 0));

/**
 * The weighted minutes the ticket's pushes have cost, from the runs the board holds.
 * @param ctx the pool whose queue holds the runs
 * @param key the ticket's key
 */
const weightedOf = (ctx: PoolContext, key: string): number => ticketFiguresOf(ctx.store.get().ciSpend?.[key]).weighted;

/**
 * Whether the board may act on this run's worker: it is running, on its own, with nobody talking to it. A run still starting is acted on once it runs.
 * @param entry the run on the board
 */
const actable = (entry: Entry): boolean => entry.phase === "running" && entry.batch === undefined && entry.talk !== true;

/**
 * One sweep: read the CI of every run that is starting, running, or finished with a pull request open, and act on the budget. Never throws, and never overlaps itself. The caller does not wait on it. A code host without
 * `readBranchCi` changes nothing.
 * @param ctx the pool whose queue, settings and code host the sweep uses
 */
export async function watchCiSpend(ctx: PoolContext): Promise<void> {
  if (sweeping.has(ctx)) return;
  const { codeHost } = ctx;
  const { readBranchCi } = codeHost;
  if (readBranchCi === undefined) return sayOnce(ctx, "no-host", "the code host reads no branch's CI (contract 1.22), so what pushes cost is not counted and no budget is kept");
  sweeping.add(ctx);
  await sweepOnce(ctx, readBranchCi.bind(codeHost));
}

type ReadBranchCi = NonNullable<PoolContext["codeHost"]["readBranchCi"]>;

async function sweepOnce(ctx: PoolContext, readBranchCi: ReadBranchCi): Promise<void> {
  try {
    const counted = await attemptAsync(() => countCi(ctx, readBranchCi));
    if (!counted.ok) log(`the CI of the runs could not be counted: ${messageOf(counted.error)}`);
  } finally {
    sweeping.delete(ctx);
  }
}

async function countCi(ctx: PoolContext, readBranchCi: ReadBranchCi): Promise<void> {
  const { store } = ctx;
  const settings = liveCiSettings(ctx, (problem) => sayOnce(ctx, `settings ${problem}`, problem));
  if (store.get().ciBudget !== settings.budget) update(ctx, (queue) => ({ ...queue, ciBudget: settings.budget }));
  const runs = store.get().entries.filter((entry) => budgeted(entry) || closing(ctx, entry));
  for (const entry of firstReadsLimited(ctx, runs.filter((each) => dueToRead(ctx, each)))) await readTicket(ctx, entry, readBranchCi);
  for (const entry of runs.filter(budgeted)) await act(ctx, entry.ticket.key, settings);
}

/**
 * Whether the sweep reads the CI of `entry`, a run on `ctx`'s queue, for its closing read (HEY-201): a run of its own with a repository, finished, whose pull requests have all merged or closed, of a ticket the board holds a record of. It is read once, and then while one of
 * its workflow runs is not completed, for {@link CLOSING_READS_MS} after that read. A ticket with no record was never counted, so it is not asked about now.
 */
function closing(ctx: PoolContext, entry: Entry): boolean {
  const { batch, repos, phase } = entry;
  const record = ctx.store.get().ciSpend?.[entry.ticket.key];
  const settled = batch === undefined && (repos?.length ?? 0) > 0 && phase === "finished" && pullsOf(entry).length > 0 && openPulls(entry).length === 0;
  if (!settled || record === undefined) return false;
  if (record.closedReadAt === undefined) return true;
  return ctx.now() - record.closedReadAt < CLOSING_READS_MS && Object.values(record.runs).some((run) => run.status !== "completed");
}

/**
 * Whether nothing reads the jobs of a ticket's CI `record` any more at `now` (HEY-274), so that its counted runs can become a total. Its readers are the budget, while the ticket's run on the board (`entry`, or undefined for a ticket that left) is
 * live or has a pull request open; the closing read, and the reads for {@link CLOSING_READS_MS} after it; and the CI ledger, which its caller asks. A run that ended without a pull request is given the same time, since its round may go on. PURE.
 */
export function isCiReadOver(entry: Entry | undefined, record: TicketCi, now: number): boolean {
  if (entry === undefined) return true;
  if (entry.phase !== "finished" || budgeted(entry)) return false;
  const awaitsClosingRead = record.closedReadAt === undefined && entry.batch === undefined && (entry.repos?.length ?? 0) > 0 && pullsOf(entry).length > 0;
  return !awaitsClosingRead && now - Math.max(record.closedReadAt ?? 0, entry.finishedAt ?? 0) >= CLOSING_READS_MS;
}

/**
 * The entries due to be read, with no more than {@link FIRST_READS_PER_SWEEP} of the tickets this board has not read in full since it started: runs that are budgeted before closing reads, then the ones tried longest ago first.
 * @param ctx the pool whose tickets are read
 * @param due the entries due to be read, in the order the sweep holds them
 */
function firstReadsLimited(ctx: PoolContext, due: readonly Entry[]): Entry[] {
  const unread = (entry: Entry): boolean => lastRead.get(ctx)?.has(entry.ticket.key) !== true;
  const tried = (entry: Entry): number => lastTried.get(ctx)?.get(entry.ticket.key) ?? Number.NEGATIVE_INFINITY;
  const closingOnly = (entry: Entry): number => (budgeted(entry) ? 0 : 1);
  const allowed = new Set(due.filter(unread).sort((a, b) => closingOnly(a) - closingOnly(b) || tried(a) - tried(b)).slice(0, FIRST_READS_PER_SWEEP));
  return due.filter((entry) => !unread(entry) || allowed.has(entry));
}

/** Act on the budget for the run of ticket `key`, from the runs `ctx`'s queue holds now, with this sweep's `settings`. */
async function act(ctx: PoolContext, key: string, settings: CiSettings): Promise<void> {
  const spending = await spendingOf(ctx, key, settings);
  if (spending === null) return;
  const step = budgetStep(spending.weighted, spending.budget, ctx.store.get().ciSpend?.[key]);
  if (step.kind === "warn") await warn(ctx, spending);
  else if (step.kind === "hold") await holdOrWarn(ctx, spending, step.multiple);
}

/**
 * The run of ticket `key` on `ctx` and its spend against the budget of `settings`, or null when there is nothing to act on. The visibility is asked without holding the loop, so the run is taken as it is after the answer: one that a person began to
 * talk to, or that stopped running, is not acted on as it was before.
 */
async function spendingOf(ctx: PoolContext, key: string, settings: CiSettings): Promise<Spending | null> {
  const { budget } = settings;
  const asked = find(ctx.store.get(), key);
  const weighted = weightedOf(ctx, key);
  const overBudget = budget > 0 && weighted > budget;
  if (asked === undefined || !budgeted(asked) || !overBudget) return null;
  const advisory = await markedAdvisory(ctx, asked, settings);
  const entry = find(ctx.store.get(), key);
  return entry === undefined || !budgeted(entry) ? null : { entry, weighted, budget, advisory };
}

/**
 * Whether the run of `entry` is advisory, recorded on `ctx`'s queue when that changes (an idle sweep writes nothing): it works only in public repositories, and `settings` do not hold those.
 * @param ctx the pool whose queue records the flag
 * @param entry the run on the board
 * @param settings the CI settings of this sweep
 * @param settings.holdPublic whether public repositories are held too
 */
async function markedAdvisory(ctx: PoolContext, entry: Entry, { holdPublic }: CiSettings): Promise<boolean> {
  const key = entry.ticket.key;
  const advisory = !holdPublic && await onlyPublic(ctx, entry);
  if ((ctx.store.get().ciSpend?.[key]?.advisory === true) !== advisory) update(ctx, (queue) => recordAdvisory(queue, key, { advisory }));
  return advisory;
}

/** Take the hold at `multiple` when it is due, unless `spending` says the run is advisory. Otherwise record on `ctx`'s queue a multiple that only old jobs reached as held, and warn a worker that was never warned. */
async function holdOrWarn(ctx: PoolContext, spending: Spending, multiple: number): Promise<void> {
  const { entry: { ticket: { key } }, weighted, budget, advisory } = spending;
  const record = ctx.store.get().ciSpend?.[key];
  const gate = holdDue(record, runsOf(ctx.store.get(), key), { budget, now: ctx.now() });
  if (gate === "due" && !advisory) return hold(ctx, spending, multiple);
  if (gate === "backfill") {
    update(ctx, (queue) => recordBudgetStep(queue, key, { held: multiple, heldBudget: budget }));
    log(`${key}: its ticket's CI is ~${weighted} weighted minutes (${multiple}× the budget of ${budget}), which jobs started since its history was read or its last hold did not take it to, so it is not held`);
  }
  if (record?.warned === undefined) await warn(ctx, spending);
}

/** Warn the worker of the run `spending` describes, past its budget, once, and record it on `ctx`'s queue. A finished run has no pane: its card shows the line in amber, and that is all. */
async function warn(ctx: PoolContext, spending: Spending): Promise<void> {
  const { entry, weighted, budget } = spending;
  const key = entry.ticket.key;
  if (!await workerTold(ctx, spending)) return;
  update(ctx, (queue) => recordBudgetStep(queue, key, { warned: weighted }));
  log(`${key}: its ticket's CI is ~${weighted} weighted minutes, past the budget of ${budget}${isLive(entry) ? "; its worker was told" : ""}`);
}

/** Whether the worker of the run `spending` describes needs no telling or has now been told, through `ctx`: a finished run has no pane, and a live one is told only while it is running. A run still starting is told by a later sweep. */
async function workerTold(ctx: PoolContext, spending: Spending): Promise<boolean> {
  if (!isLive(spending.entry)) return true;
  return actable(spending.entry) && await tellWorker(ctx, spending);
}

/**
 * Tell the running worker `spending` describes, in its pane on `ctx`'s herdr, that its ticket is past the budget. True when herdr took the prompt; a refusal is said and the next sweep tells it again.
 * @param ctx the pool whose herdr holds the pane
 * @param spending the run's spend against the budget
 * @param spending.entry the run on the board
 * @param spending.weighted the weighted minutes its ticket has cost
 * @param spending.budget the budget the ticket is held to
 * @param spending.advisory whether the run is advisory
 */
async function tellWorker(ctx: PoolContext, { entry, weighted, budget, advisory }: Spending): Promise<boolean> {
  const refusal = await sendToAgentAsync(ctx, runPlace(ctx, entry), warnPrompt(weighted, budget, { advisory }));
  if (refusal !== null) log(`${entry.ticket.key} could not be told its ticket is past its CI budget: ${refusal}`);
  return refusal === null;
}

type HoldFacts = Readonly<{ key: string; reason: string; recorded: BudgetStepRecord }>;

/**
 * Hold the run `spending` describes at `multiple` times the budget, on `ctx`. A running run is stopped and queued again, as the update drain stops one, with the session its agent had; nothing is queued beside an agent that would not close, and the next sweep tries again. A
 * finished run is not stopped. A run still starting, or one a person is talking to, is left for a later sweep. The close is asked without holding the loop, so a run that ended or was stopped meanwhile is not queued again.
 * @param ctx the pool the run is on
 * @param spending the run's spend against the budget
 * @param spending.entry the run on the board
 * @param spending.weighted the weighted minutes its ticket has cost
 * @param spending.budget the budget the ticket is held to
 * @param multiple the multiple of the budget the hold is taken at
 */
async function hold(ctx: PoolContext, { entry, weighted, budget }: Spending, multiple: number): Promise<void> {
  const { now } = ctx;
  const key = entry.ticket.key;
  const facts: HoldFacts = { key, reason: holdReason(weighted, budget, multiple), recorded: { warned: weighted, held: multiple, heldBudget: budget, heldAt: now() } };
  if (entry.phase === "finished") return holdFinishedRun(ctx, facts);
  if (!actable(entry) || !await closedOrGone(ctx, entry, "for its CI spend")) return;
  if (!actable(find(ctx.store.get(), key) ?? entry)) return;
  requeueRun(ctx, entry, facts);
}

function holdFinishedRun(ctx: PoolContext, { key, reason, recorded }: HoldFacts): void {
  update(ctx, (queue) => recordBudgetStep(tellFinishedRun(queue, key, reason), key, recorded));
  log(`${key}: ${reason}; its next round carries the reason`);
}

function requeueRun(ctx: PoolContext, entry: Entry, { key, reason, recorded }: HoldFacts): void {
  const { claudeSessions, now } = ctx;
  const session = entry.workspace === undefined ? undefined : claudeSessions.get(entry.workspace);
  forgetRun(ctx, runPlace(ctx, entry).name);
  update(ctx, (queue) => recordBudgetStep(requeueForCiHold(queue, key, { reason, now: now(), session }), key, recorded));
  log(`${key}: ${reason}; its run was stopped and queued again, and resumes its session on the board's next round`);
}

/** Whether every repository the run of `entry` works in is public, as the code host of `ctx` says. One it cannot say of is taken as private, whose minutes are billed. */
async function onlyPublic(ctx: PoolContext, entry: Entry): Promise<boolean> {
  for (const repo of entry.repos ?? []) {
    const repository = await fullNameOf(ctx, repo);
    if (repository === null || await isPrivate(ctx, repository)) return false;
  }
  return true;
}

/** Whether `repository` (`owner/name`) is private, as `ctx`'s code host says: true too for a code host that reads no merge flow (contract 1.27), could not say, or threw. */
async function isPrivate(ctx: PoolContext, repository: string): Promise<boolean> {
  const known = privacy.get(ctx) ?? new Map<string, boolean>();
  privacy.set(ctx, known);
  const held = known.get(repository);
  if (held !== undefined) return held;
  const read = await attemptAsync(() => ctx.codeHost.readMergeFlow?.(repository));
  const answer: unknown = read.ok ? read.value?.private : undefined;
  if (typeof answer !== "boolean") return true;
  known.set(repository, answer);
  return answer;
}

/**
 * Say `line` in the log, once for `topic`.
 * @param ctx the pool the line is said for
 * @param topic what the line is about, so it is said once per topic
 * @param line the line the log gets
 */
function sayOnce(ctx: PoolContext, topic: string, line: string): void {
  const topics = said.get(ctx) ?? new Set<string>();
  said.set(ctx, topics);
  if (topics.has(topic)) return;
  topics.add(topic);
  log(line);
}

/**
 * Read the workflow runs of the branch of `entry`'s ticket in each repository its run works in, with `readBranchCi`, and record on `ctx`'s queue what changed, or that the history was read in full for the first time (of a branch that has run nothing
 * too: the runs it gains later are new). A repository that cannot be named, or that the code host cannot be asked about, is said once, leaves what is held as it is, and leaves the history unread.
 * Only a read that every repository answered keeps a finished run's CI from being asked again for a while, so a failed one is tried by the next sweep.
 * @param ctx the pool whose queue records the runs
 * @param entry the run on the board
 * @param readBranchCi the code host's read of a branch's workflow runs
 */
async function readTicket(ctx: PoolContext, entry: Entry, readBranchCi: ReadBranchCi): Promise<void> {
  const { store, now } = ctx;
  const key = entry.ticket.key;
  const began = now();
  const closingRead = closing(ctx, entry);
  noteTime({ times: lastTried, ctx, key, now: began });
  const { read, readInFull } = await readAllRepos(ctx, entry, readBranchCi);
  const record = store.get().ciSpend?.[key];
  const firstFull = readInFull && record?.historyReadAt === undefined;
  if (firstFull || saysMore(record, read)) update(ctx, (queue) => recordRuns(queue, key, { read, now: now(), fullSince: readInFull ? began : undefined }));
  if (readInFull && closingRead) update(ctx, (queue) => recordClosedRead(queue, key, began));
}

async function readAllRepos(ctx: PoolContext, entry: Entry, readBranchCi: ReadBranchCi): Promise<Readonly<{ read: BranchCiRun[]; readInFull: boolean }>> {
  const { now } = ctx;
  const read: BranchCiRun[] = [];
  let readInFull = true;
  for (const repo of entry.repos ?? []) {
    const runs = await readRepo({ ctx, entry, repo, readBranchCi });
    if (runs === null) readInFull = false;
    else read.push(...runs);
  }
  if (readInFull) noteTime({ times: lastRead, ctx, key: entry.ticket.key, now: now() });
  return { read, readInFull };
}

async function readRepo({ ctx, entry, repo, readBranchCi }: Readonly<{ ctx: PoolContext; entry: Entry; repo: string; readBranchCi: ReadBranchCi }>): Promise<readonly BranchCiRun[] | null> {
  const { store } = ctx;
  const key = entry.ticket.key;
  const repository = await fullNameOf(ctx, repo);
  if (repository === null) {
    sayOnce(ctx, `${key} ${repo} clone`, `${key}: ${repo} names no repository on the code host, so its CI was not read`);
    return null;
  }
  const runs = await readBranchCi(repository, entry.ticket.branch, settledAttempts(store.get(), key));
  if (runs === null) sayOnce(ctx, `${key} ${repository} read`, `${key}: the workflow runs on ${entry.ticket.branch} in ${repository} could not be read, so its CI was not counted; the next sweep asks again`);
  return runs;
}

/** Whether the runs `read` say more of a ticket's CI than its `record` holds. PURE. */
function saysMore(record: TicketCi | undefined, read: readonly BranchCiRun[]): boolean {
  const held = record?.runs ?? {};
  return JSON.stringify(mergedRuns(held, read, record?.total)) !== JSON.stringify(held);
}

/**
 * Record `key` at `now` in the pool's `times`.
 * @param time what is recorded
 * @param time.times the times kept per pool, by ticket key
 * @param time.ctx the pool the time is kept for
 * @param time.key the ticket's key
 * @param time.now the time, in ms since the epoch
 */
function noteTime({ times, ctx, key, now }: Readonly<{ times: WeakMap<PoolContext, Map<string, number>>; ctx: PoolContext; key: string; now: number }>): void {
  const held = times.get(ctx) ?? new Map<string, number>();
  times.set(ctx, held);
  held.set(key, now);
}

/**
 * The repository (`owner/name`) a clone's `origin` names on the code host, or null when it cannot be read or names another host's. A clone with no `origin` is one the code host cannot be asked about, so the caller says it.
 * @param ctx the pool whose clones and code host are used
 * @param repo the clone's name in the settings, or a repository already named as `owner/name`
 */
async function fullNameOf(ctx: PoolContext, repo: string): Promise<string | null> {
  if (repo.includes("/")) return repo;
  const known = knownNamesOf(ctx);
  const held = known.get(repo);
  if (held !== undefined) return held;
  const clone = ctx.settings.clones[repo];
  const repositories = ctx.codeHost.repositories;
  if (clone === undefined || repositories === undefined) return null;
  const fullName = await fullNameAtClone(ctx, { repositories, clone });
  if (fullName !== null) known.set(repo, fullName);
  return fullName;
}

function knownNamesOf(ctx: PoolContext): Map<string, string> {
  const known = resolved.get(ctx) ?? new Map<string, string>();
  resolved.set(ctx, known);
  return known;
}

async function fullNameAtClone(ctx: PoolContext, { repositories, clone }: Readonly<{ repositories: NonNullable<PoolContext["codeHost"]["repositories"]>; clone: string }>): Promise<string | null> {
  try {
    const named = repositories.repositoryOfRemote((await ctx.git(clone, ["remote", "get-url", "origin"])).trim());
    return named?.fullName ?? null;
  } catch (err) {
    void err;
    return null;
  }
}

/**
 * Whether the sweep reads this run's CI now. A live run is read every sweep: its pushes are what cost. A finished run is read when it has not been read since the board started, while any of its workflow runs is not completed, and otherwise once every
 * {@link FINISHED_READ_MS}, so the code host is not asked about every quiet pull request every three minutes. A run whose closing read is still to make is read at once, without the quiet time (a workflow run may have begun since the last read), and again after {@link FINISHED_READ_MS} when that read failed (HEY-201). It reads the queue and the clock and changes nothing.
 * @param ctx the pool whose queue and clock are read
 * @param entry the run on the board
 */
function dueToRead(ctx: PoolContext, entry: Entry): boolean {
  if (isLive(entry)) return true;
  if (closingReadDue(ctx, entry)) return closingReadRetryable(ctx, entry);
  const runs = runsOf(ctx.store.get(), entry.ticket.key);
  const read = lastRead.get(ctx)?.get(entry.ticket.key);
  return runs.some((run) => run.status !== "completed") || read === undefined || ctx.now() - read >= FINISHED_READ_MS;
}

/** Whether the closing read of `entry`'s ticket on `ctx`'s queue has not been made yet. */
const closingReadDue = (ctx: PoolContext, entry: Entry): boolean => closing(ctx, entry) && ctx.store.get().ciSpend?.[entry.ticket.key]?.closedReadAt === undefined;

/** Whether the last read of `entry`'s ticket on `ctx`'s queue did not fail, or failed {@link FINISHED_READ_MS} ago: a closing read that keeps failing is not asked again every sweep. */
const closingReadRetryable = (ctx: PoolContext, entry: Entry): boolean => {
  const key = entry.ticket.key;
  const tried = lastTried.get(ctx)?.get(key);
  const read = lastRead.get(ctx)?.get(key);
  const failed = tried !== undefined && (read === undefined || read < tried);
  return !failed || ctx.now() - tried >= FINISHED_READ_MS;
};
