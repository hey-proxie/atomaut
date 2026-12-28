import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { offerToAgentAsync } from "../pool-resume/pool-resume.ts";
import { atRefusalLevel } from "../../herdr-agents/prompt-refusals.ts";
import { forgetRun, log, runPlace, update } from "../pool/pool-state.ts";
import { find, isLive } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { openPulls, pullsOf } from "../board-view/view-types-and-filters.ts";
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { budgetStep, holdDue, holdReason, warnPrompt } from "./budget.ts";
import { requeueForCiHold, tellFinishedRun } from "./hold.ts";
import { liveCiSettings } from "./live-settings.ts";
import type { CiSettings } from "./index.types.ts";
import { mergedRuns, recordAdvisory, recordBudgetStep, recordClosedRead, recordRuns, runsOf, settledAttempts } from "./store.ts";
import type { TicketCi } from "./store.types.ts";
import { ticketFiguresOf } from "./total.ts";
import type { HoldFacts, ReadBranchCi, ReadOfRepositories, RepositoryNames, RepositoryRead, RunsRead, Spending, TimeNote } from "./watch.types.ts";
import { isClosedOrGone } from "../pool-start/pool-drain.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { DEFAULT_CADENCE_MS } from "../repeated-reads/repeated-reads.ts";
import { underWay } from "../pool/work-under-way.ts";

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

/**
 * Whether the board acts on the budget of `entry`, and reads its CI as it goes: a run of its own (not a batch's planning run) with a repository, that is live, or finished with a pull request open.
 * A live run is read as soon as its worker pushes, before a pull request exists, since the pushes that cost the most are a live worker's.
 * @param entry the run on the board
 */
const isBudgeted = (entry: Entry): boolean =>
  entry.batch === undefined && (entry.repos?.length ?? 0) > 0 && (isLive(entry) || (entry.phase === "finished" && openPulls(entry).length > 0));

/**
 * The weighted minutes the ticket's pushes have cost, from the runs the board holds.
 * @param context the pool whose queue holds the runs
 * @param key the ticket's key
 */
const weightedOf = (context: PoolContext, key: string): number => ticketFiguresOf(context.store.get().ciSpend?.[key]).weighted;

/**
 * Whether the board may act on this run's worker: it is running, on its own, with nobody talking to it. A run still starting is acted on once it runs.
 * @param entry the run on the board
 */
const isActable = (entry: Entry): boolean => entry.phase === "running" && entry.batch === undefined && entry.talk !== true;

/**
 * One sweep: read the CI of every run that is starting, running, or finished with a pull request open, and act on the budget. Never throws, and never overlaps itself. The caller does not wait on it. A code host without
 * `readBranchCi` changes nothing.
 * @param context the pool whose queue, settings and code host the sweep uses
 */
export async function watchCiSpend(context: PoolContext): Promise<void> {
  if (sweeping.has(context)) return;
  const { codeHost } = context;
  const { readBranchCi } = codeHost;
  if (readBranchCi === undefined) return sayOnce(context, "no-host", "the code host reads no branch's CI (contract 1.22), so what pushes cost is not counted and no budget is kept");
  sweeping.add(context);
  await underWay(context, "the CI spend watch", sweepOnce(context, readBranchCi.bind(codeHost)));
}

async function sweepOnce(context: PoolContext, readBranchCi: ReadBranchCi): Promise<void> {
  try {
    const counted = await attemptAsync(() => countCi(context, readBranchCi));
    if (!counted.ok) log(`the CI of the runs could not be counted: ${messageOf(counted.error)}`);
  } finally {
    sweeping.delete(context);
  }
}

async function countCi(context: PoolContext, readBranchCi: ReadBranchCi): Promise<void> {
  const { store } = context;
  const settings = liveCiSettings(context, (problem) => sayOnce(context, `settings ${problem}`, problem));
  if (store.get().ciBudget !== settings.budget) update(context, (queue) => ({ ...queue, ciBudget: settings.budget }));
  const runs = store.get().entries.filter((entry) => isBudgeted(entry) || isReadForClosing(context, entry));
  const due = runs.filter((each) => isDueToRead(context, each));
  for (const entry of firstReadsLimited(context, due)) await readTicket(context, entry, readBranchCi);
  const budgetedRuns = runs.filter(isBudgeted);
  for (const entry of budgetedRuns) await act(context, entry.ticket.key, settings);
}

/**
 * Whether the sweep reads the CI of `entry`, a run on `context`'s queue, for its closing read (HEY-201): a run of its own with a repository, finished, whose pull requests have all merged or closed, of a ticket the board holds a record of. It is read once, and then while one of
 * its workflow runs is not completed, for {@link CLOSING_READS_MS} after that read. A ticket with no record was never counted, so it is not asked about now.
 * @param context the pool whose queue is read
 */
function isReadForClosing(context: PoolContext, entry: Entry): boolean {
  const { batch, repos, phase } = entry;
  const record = context.store.get().ciSpend?.[entry.ticket.key];
  const isSettled = batch === undefined && (repos?.length ?? 0) > 0 && phase === "finished" && pullsOf(entry).length > 0 && openPulls(entry).length === 0;
  if (!isSettled || record === undefined) return false;
  if (record.closedReadAt === undefined) return true;
  return context.now() - record.closedReadAt < CLOSING_READS_MS && Object.values(record.runs).some((run) => run.status !== "completed");
}

/**
 * Whether nothing reads the jobs of a ticket's CI `record` any more at `now` (HEY-274), so that its counted runs can become a total. Its readers are the budget, while the ticket's run on the board (`entry`, or undefined for a ticket that left) is
 * live or has a pull request open; the closing read, and the reads for {@link CLOSING_READS_MS} after it; and the CI ledger, which its caller asks. A run that ended without a pull request is given the same time, since its round may go on. PURE.
 */
export function isCiReadOver(entry: Entry | undefined, record: TicketCi, now: number): boolean {
  if (entry === undefined) return true;
  if (entry.phase !== "finished" || isBudgeted(entry)) return false;
  const isAwaitsClosingRead = record.closedReadAt === undefined && entry.batch === undefined && (entry.repos?.length ?? 0) > 0 && pullsOf(entry).length > 0;
  return !isAwaitsClosingRead && now - Math.max(record.closedReadAt ?? 0, entry.finishedAt ?? 0) >= CLOSING_READS_MS;
}

/**
 * The entries due to be read, with no more than {@link FIRST_READS_PER_SWEEP} of the tickets this board has not read in full since it started: runs that are budgeted before closing reads, then the ones tried longest ago first.
 * @param context the pool whose tickets are read
 * @param due the entries due to be read, in the order the sweep holds them
 */
function firstReadsLimited(context: PoolContext, due: readonly Entry[]): Entry[] {
  const isUnread = (entry: Entry): boolean => lastRead.get(context)?.has(entry.ticket.key) !== true;
  const tried = (entry: Entry): number => lastTried.get(context)?.get(entry.ticket.key) ?? -Infinity;
  const closingOnly = (entry: Entry): number => (isBudgeted(entry) ? 0 : 1);
  const allowed = new Set(due.filter(isUnread).toSorted((a, b) => closingOnly(a) - closingOnly(b) || tried(a) - tried(b)).slice(0, FIRST_READS_PER_SWEEP));
  return due.filter((entry) => !isUnread(entry) || allowed.has(entry));
}

/**
 * Act on the budget for the run of ticket `key`, from the runs `context`'s queue holds now, with this sweep's `settings`.
 * @param context the pool whose queue, settings and herdr the run is on
 */
async function act(context: PoolContext, key: string, settings: CiSettings): Promise<void> {
  const spending = await spendingOf(context, key, settings);
  if (spending === null) return;
  const step = budgetStep(spending.weighted, spending.budget, context.store.get().ciSpend?.[key]);
  if (step.kind === "warn") await warn(context, spending);
  else if (step.kind === "hold") await holdOrWarn(context, spending, step.multiple);
}

/**
 * The run of ticket `key` on `context` and its spend against the budget of `settings`, or null when there is nothing to act on. The visibility is asked without holding the loop, so the run is taken as it is after the answer: one that a person began to
 * talk to, or that stopped running, is not acted on as it was before.
 * @param context the pool whose queue holds the run
 */
async function spendingOf(context: PoolContext, key: string, settings: CiSettings): Promise<Spending | null> {
  const { budget } = settings;
  const asked = find(context.store.get(), key);
  const weighted = weightedOf(context, key);
  const isOverBudget = budget > 0 && weighted > budget;
  if (!isOverBudget || asked === undefined || !isBudgeted(asked)) return null;
  const advisory = await markedAdvisory(context, asked, settings);
  const entry = find(context.store.get(), key);
  return entry === undefined || !isBudgeted(entry) ? null : { entry, weighted, budget, advisory };
}

/**
 * Whether the run of `entry` is advisory, recorded on `context`'s queue when that changes (an idle sweep writes nothing): it works only in public repositories, and `settings` do not hold those.
 * @param context the pool whose queue records the flag
 * @param entry the run on the board
 * @param settings the CI settings of this sweep
 * @param settings.holdPublic whether public repositories are held too
 */
async function markedAdvisory(context: PoolContext, entry: Entry, { holdPublic }: CiSettings): Promise<boolean> {
  const key = entry.ticket.key;
  const advisory = !holdPublic && await isPublicOnly(context, entry);
  const wasAdvisory = context.store.get().ciSpend?.[key]?.advisory === true;
  if (wasAdvisory !== advisory) update(context, (queue) => recordAdvisory(queue, key, { advisory }));
  return advisory;
}

/**
 * Take the hold at `multiple` when it is due, unless `spending` says the run is advisory. Otherwise record on `context`'s queue a multiple that only old jobs reached as held, and warn a worker that was never warned.
 * @param context the pool the run is on
 */
async function holdOrWarn(context: PoolContext, spending: Spending, multiple: number): Promise<void> {
  const { entry, weighted, budget, advisory } = spending;
  const key = entry.ticket.key;
  const record = context.store.get().ciSpend?.[key];
  const gate = holdDue(record, runsOf(context.store.get(), key), { budget, now: context.now() });
  if (gate === "due" && !advisory) return hold(context, spending, multiple);
  if (gate === "backfill") {
    update(context, (queue) => recordBudgetStep(queue, key, { held: multiple, heldBudget: budget }));
    log(`${key}: its ticket's CI is ~${weighted} weighted minutes (${multiple}× the budget of ${budget}), which jobs started since its history was read or its last hold did not take it to, so it is not held`);
  }
  if (record?.warned === undefined) await warn(context, spending);
}

/**
 * Warn the worker of the run `spending` describes, past its budget, once, and record it on `context`'s queue. A finished run has no pane: its card shows the line in amber, and that is all.
 * @param context the pool whose queue records the warning
 */
async function warn(context: PoolContext, spending: Spending): Promise<void> {
  const { entry, weighted, budget } = spending;
  if (!await workerTold(context, spending)) return;
  const key = entry.ticket.key;
  update(context, (queue) => recordBudgetStep(queue, key, { warned: weighted }));
  log(`${key}: its ticket's CI is ~${weighted} weighted minutes, past the budget of ${budget}${isLive(entry) ? "; its worker was told" : ""}`);
}

/**
 * Whether the worker of the run `spending` describes needs no telling or has now been told, through `context`: a finished run has no pane, and a live one is told only while it is running. A run still starting is told by a later sweep.
 * @param context the pool whose herdr holds the worker's pane
 */
async function workerTold(context: PoolContext, spending: Spending): Promise<boolean> {
  if (!isLive(spending.entry)) return true;
  return isActable(spending.entry) && await tellWorker(context, spending);
}

/**
 * Tell the running worker `spending` describes, in its pane on `context`'s herdr, that its ticket is past the budget. True when herdr took the prompt; a refusal is said and the next sweep tells it again.
 * @param context the pool whose herdr holds the pane
 * @param spending the run's spend against the budget
 * @param spending.entry the run on the board
 * @param spending.weighted the weighted minutes its ticket has cost
 * @param spending.budget the budget the ticket is held to
 * @param spending.advisory whether the run is advisory
 */
async function tellWorker(context: PoolContext, { entry, weighted, budget, advisory }: Spending): Promise<boolean> {
  const refusal = await offerToAgentAsync(context, runPlace(context, entry), warnPrompt(weighted, budget, { advisory }));
  if (refusal !== null) log(atRefusalLevel(`${entry.ticket.key} could not be told its ticket is past its CI budget: ${refusal}`, refusal));
  return refusal === null;
}

/**
 * Hold the run `spending` describes at `multiple` times the budget, on `context`. A running run is stopped and queued again, as the update drain stops one, with the session its agent had; nothing is queued beside an agent that would not close, and the next sweep tries again. A
 * finished run is not stopped. A run still starting, or one a person is talking to, is left for a later sweep. The close is asked without holding the loop, so a run that ended or was stopped meanwhile is not queued again.
 * @param context the pool the run is on
 * @param spending the run's spend against the budget
 * @param spending.entry the run on the board
 * @param spending.weighted the weighted minutes its ticket has cost
 * @param spending.budget the budget the ticket is held to
 * @param multiple the multiple of the budget the hold is taken at
 */
async function hold(context: PoolContext, { entry, weighted, budget }: Spending, multiple: number): Promise<void> {
  const { now } = context;
  const key = entry.ticket.key;
  const facts: HoldFacts = { key, reason: holdReason(weighted, budget, multiple), recorded: { warned: weighted, held: multiple, heldBudget: budget, heldAt: now() } };
  if (entry.phase === "finished") return holdFinishedRun(context, facts);
  if (!isActable(entry) || !await isClosedOrGone(context, entry, "for its CI spend") || !isActable(find(context.store.get(), key) ?? entry)) return;
  requeueRun(context, entry, facts);
}

function holdFinishedRun(context: PoolContext, { key, reason, recorded }: HoldFacts): void {
  update(context, (queue) => recordBudgetStep(tellFinishedRun(queue, key, reason), key, recorded));
  log(`${key}: ${reason}; its next round carries the reason`);
}

function requeueRun(context: PoolContext, entry: Entry, { key, reason, recorded }: HoldFacts): void {
  const { claudeSessions, now } = context;
  const session = entry.workspace === undefined ? undefined : claudeSessions.get(entry.workspace);
  forgetRun(context, runPlace(context, entry).name);
  update(context, (queue) => recordBudgetStep(requeueForCiHold(queue, key, { reason, now: now(), session }), key, recorded));
  log(`${key}: ${reason}; its run was stopped and queued again, and resumes its session on the board's next round`);
}

/**
 * Whether every repository the run of `entry` works in is public, as the code host of `context` says. One it cannot say of is taken as private, whose minutes are billed.
 * @param context the pool whose code host is asked
 */
async function isPublicOnly(context: PoolContext, entry: Entry): Promise<boolean> {
  const repos = entry.repos ?? [];
  for (const repository_ of repos) {
    const repository = await fullNameOf(context, repository_);
    if (repository === null || await isPrivate(context, repository)) return false;
  }
  return true;
}

/**
 * Whether `repository` (`owner/name`) is private, as `context`'s code host says: true too for a code host that reads no merge flow (contract 1.27), could not say, or threw.
 * @param context the pool whose code host is asked
 */
async function isPrivate(context: PoolContext, repository: string): Promise<boolean> {
  const known = privacy.get(context) ?? new Map<string, boolean>();
  privacy.set(context, known);
  const held = known.get(repository);
  if (held !== undefined) return held;
  const read = await attemptAsync(() => context.codeHost.readMergeFlow?.(repository));
  const answer: unknown = read.ok ? read.value?.private : undefined;
  if (typeof answer !== "boolean") return true;
  known.set(repository, answer);
  return answer;
}

/**
 * Say `line` in the log, once for `topic`.
 * @param context the pool the line is said for
 * @param topic what the line is about, so it is said once per topic
 * @param line the line the log gets
 */
function sayOnce(context: PoolContext, topic: string, line: string): void {
  const topics = said.get(context) ?? new Set<string>();
  said.set(context, topics);
  if (topics.has(topic)) return;
  topics.add(topic);
  log(line);
}

/**
 * Read the workflow runs of the branch of `entry`'s ticket in each repository its run works in, with `readBranchCi`, and record on `context`'s queue what changed, or that the history was read in full for the first time (of a branch that has run nothing
 * too: the runs it gains later are new). A repository that cannot be named, or that the code host cannot be asked about, is said once, leaves what is held as it is, and leaves the history unread.
 * Only a read that every repository answered keeps a finished run's CI from being asked again for a while, so a failed one is tried by the next sweep.
 * @param context the pool whose queue records the runs
 * @param entry the run on the board
 * @param readBranchCi the code host's read of a branch's workflow runs
 */
async function readTicket(context: PoolContext, entry: Entry, readBranchCi: ReadBranchCi): Promise<void> {
  const { store, now } = context;
  const key = entry.ticket.key;
  const began = now();
  const isClosingRead = isReadForClosing(context, entry);
  noteTime({ times: lastTried, context, key, now: began });
  const { read, readInFull } = await readAllRepos(context, entry, readBranchCi);
  const record = store.get().ciSpend?.[key];
  const firstFull = readInFull && record?.historyReadAt === undefined;
  if (firstFull || isSayingMore(record, read)) update(context, (queue) => recordRuns(queue, key, { read, now: now(), fullSince: readInFull ? began : undefined }));
  if (readInFull && isClosingRead) update(context, (queue) => recordClosedRead(queue, key, began));
}

async function readAllRepos(context: PoolContext, entry: Entry, readBranchCi: ReadBranchCi): Promise<ReadOfRepositories> {
  const read: BranchCiRun[] = [];
  let isReadInFull = true;
  const repos = entry.repos ?? [];
  for (const repository of repos) {
    const runs = await readRepository({ context, entry, repository, readBranchCi });
    if (runs === null) isReadInFull = false;
    else read.push(...runs);
  }
  if (isReadInFull) noteTime({ times: lastRead, context, key: entry.ticket.key, now: context.now() });
  return { read, readInFull: isReadInFull };
}

async function readRepository({ context, entry, repository, readBranchCi }: RepositoryRead): Promise<readonly BranchCiRun[] | null> {
  const { store } = context;
  const key = entry.ticket.key;
  const fullName = await fullNameOf(context, repository);
  if (fullName === null) {
    sayOnce(context, `${key} ${repository} clone`, `${key}: ${repository} names no repository on the code host, so its CI was not read`);
    return null;
  }
  const runs = await readBranchCi(fullName, entry.ticket.branch, settledAttempts(store.get(), key));
  noteRunsRead(context, entry, { fullName, runs });
  return runs;
}

/** Tells the rule of repeated reads (HEY-448) of `context` whether the workflow `runs` of `entry`'s branch in `fullName` were read. */
function noteRunsRead(context: PoolContext, entry: Entry, { fullName, runs }: RunsRead): void {
  const { key, branch } = entry.ticket;
  const read = `ci ${key} ${fullName}`;
  if (runs !== null) return readAnswered(context, read);
  const words = `${key}: the workflow runs on ${branch} in ${fullName} could not be read, so its CI was not counted; the next sweep asks again`;
  readMissed(context, { key: read, service: "github", words, undone: "the CI that pushes cost is not counted", everyMs: isLive(entry) ? DEFAULT_CADENCE_MS : FINISHED_READ_MS });
}

/** Whether the runs `read` say more of a ticket's CI than its `record` holds. PURE. */
function isSayingMore(record: TicketCi | undefined, read: readonly BranchCiRun[]): boolean {
  const held = record?.runs ?? {};
  return JSON.stringify(mergedRuns(held, read, record?.total)) !== JSON.stringify(held);
}

/**
 * Record `key` at `now` in the pool's `times`.
 * @param time what is recorded
 * @param time.times the times kept per pool, by ticket key
 * @param time.context the pool the time is kept for
 * @param time.key the ticket's key
 * @param time.now the time, in ms since the epoch
 */
function noteTime({ times, context, key, now }: TimeNote): void {
  const held = times.get(context) ?? new Map<string, number>();
  times.set(context, held);
  held.set(key, now);
}

/**
 * The repository (`owner/name`) a clone's `origin` names on the code host, or null when it cannot be read or names another host's. A clone with no `origin` is one the code host cannot be asked about, so the caller says it.
 * @param context the pool whose clones and code host are used
 * @param repository the clone's name in the settings, or a repository already named as `owner/name`
 */
async function fullNameOf(context: PoolContext, repository: string): Promise<string | null> {
  if (repository.includes("/")) return repository;
  const known = knownNamesOf(context);
  const held = known.get(repository);
  if (held !== undefined) return held;
  const clone = context.settings.clones[repository];
  const repositories = context.codeHost.repositories;
  if (clone === undefined || repositories === undefined) return null;
  const fullName = await fullNameAtClone(context, { repositories, clone });
  if (fullName !== null) known.set(repository, fullName);
  return fullName;
}

function knownNamesOf(context: PoolContext): Map<string, string> {
  const known = resolved.get(context) ?? new Map<string, string>();
  resolved.set(context, known);
  return known;
}

async function fullNameAtClone(context: PoolContext, { repositories, clone }: RepositoryNames): Promise<string | null> {
  try {
    const origin = await context.git(clone, ["remote", "get-url", "origin"]);
    return repositories.repositoryOfRemote(origin.trim())?.fullName ?? null;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * Whether the sweep reads this run's CI now. A live run is read every sweep: its pushes are what cost. A finished run is read when it has not been read since the board started, while any of its workflow runs is not completed, and otherwise once every
 * {@link FINISHED_READ_MS}, so the code host is not asked about every quiet pull request every three minutes. A run whose closing read is still to make is read at once, without the quiet time (a workflow run may have begun since the last read), and again after {@link FINISHED_READ_MS} when that read failed (HEY-201). It reads the queue and the clock and changes nothing.
 * @param context the pool whose queue and clock are read
 * @param entry the run on the board
 */
function isDueToRead(context: PoolContext, entry: Entry): boolean {
  if (isLive(entry)) return true;
  if (isClosingReadDue(context, entry)) return isClosingReadRetryable(context, entry);
  const runs = runsOf(context.store.get(), entry.ticket.key);
  const read = lastRead.get(context)?.get(entry.ticket.key);
  return runs.some((run) => run.status !== "completed") || read === undefined || context.now() - read >= FINISHED_READ_MS;
}

/**
 * Whether the closing read of `entry`'s ticket on `context`'s queue has not been made yet.
 * @param context the pool whose queue is read
 */
const isClosingReadDue = (context: PoolContext, entry: Entry): boolean => isReadForClosing(context, entry) && context.store.get().ciSpend?.[entry.ticket.key]?.closedReadAt === undefined;

/**
 * Whether the last read of `entry`'s ticket on `context`'s queue did not fail, or failed {@link FINISHED_READ_MS} ago: a closing read that keeps failing is not asked again every sweep.
 * @param context the pool whose queue and clock are read
 */
const isClosingReadRetryable = (context: PoolContext, entry: Entry): boolean => {
  const key = entry.ticket.key;
  const tried = lastTried.get(context)?.get(key);
  const read = lastRead.get(context)?.get(key);
  const isFailed = tried !== undefined && (read === undefined || read < tried);
  return !isFailed || context.now() - tried >= FINISHED_READ_MS;
};
