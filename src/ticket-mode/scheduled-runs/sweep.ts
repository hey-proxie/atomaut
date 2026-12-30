// @ts-check
/**
 * module: the scheduled-runs source of the board's signals (HEY-342): a scheduled workflow that failed on a default branch, which turns no pull request red
 *
 * A newest run that waits for a machine from GitHub (HEY-394, `unacquired.ts`) is left out until it no longer does, as is one that used up the board's tries (HEY-556). At most once every {@link READ_EVERY_MS} for each repository the board serves, it makes one listing of that repository's scheduled runs (`recentWorkflowRuns` with the event `schedule`, contract 4.19), judges it (`judge.ts`), and
 * writes one `scheduled-run-failed` signal for each red workflow, which `needs_attention` lists. The fix ticket is asked for by the dependency sweep (`fix-request.ts`). Only for a workflow that is red are two further reads made:
 * its file (`readRepoPath`), to drop one that is gone or no longer scheduled, and its standing (`readWorkflowStanding`), since a push or a manual run that passed is not in the listing. A read that fails changes nothing.
 */
import { errorLinesOfLog } from "../../ci/ci-log-lines.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { firstErrorLine } from "../../lib/text/first-error-line.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { WorkflowStanding } from "../../plugins/contracts/code-host/ci.types.ts";
import type { QueueFailureJob } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { MAX_LINES } from "../dependency-updates/ticket-request.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { UNREAD_LINE } from "../release-runs/sweep.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import type { DeclaredIn } from "../workflow-startups/detect.types.ts";
import { declaredBy, servedRepositories } from "../workflow-startups/sweep.ts";
import { judged } from "./judge.ts";
import { isRed, loadScheduledRuns, redWorkflows, runAddress, saveScheduledRuns, scheduledRunsPath } from "./state.ts";
import type { RedWorkflow, RepositoryRecord, ScheduledRunsRecord, WorkflowRecord } from "./state.types.ts";
import type { FailedStanding, ItemRead, RepositoryRead, RunLister, ScheduledReads } from "./sweep.types.ts";
import { forgetUnserved, forgetWorkflows, keptWorkflows, lookAtWaiting, waitingRuns } from "./unacquired.ts";

/** How often each repository's scheduled runs are listed. */
export const READ_EVERY_MS = 10 * 60 * 1000;
/** How often a workflow that is already red has its file and standing read again. */
export const CHECK_EVERY_MS = 60 * 60 * 1000;
/** How many of the newest scheduled runs are listed: one page. */
export const RUNS_READ = 100;
/** What acts on a signal. */
export const ACT = "the board asks for a fix ticket when tickets.fixRedMain is on; the next run of the workflow that passes on the default branch clears this";

const KIND = "scheduled-run-failed";

/** The boards whose read is under way: a refresh that starts meanwhile leaves it to finish. */
const running = new WeakSet<PoolContext>();

/** Where the reads of a board go when a test gives none: the repositories it serves. */
const DEFAULT_READS: ScheduledReads = { repositories: servedRepositories };

/**
 * Write the scheduled-runs record and signals of `context`'s board, when a repository's listing is due and no read is under way, from the repositories `reads` gives.
 * @param context the board
 * @param reads what the sweep reads beside the code host
 */
export async function syncScheduledRuns(context: PoolContext, reads: ScheduledReads = DEFAULT_READS): Promise<void> {
  if (running.has(context)) return;
  await lookWhileRunning(context, reads);
}

async function lookWhileRunning(context: PoolContext, reads: ScheduledReads): Promise<void> {
  try {
    running.add(context);
    await look(context, reads);
  } finally {
    running.delete(context);
  }
}

/**
 * The listings of `context`'s board that are due are read through `reads`, so an older run is forgotten before it is asked again; then the runs that wait for a machine are looked at, on every pass, so their waits hold.
 * @param context the board
 * @param reads what the sweep reads beside the code host
 */
async function look(context: PoolContext, reads: ScheduledReads): Promise<void> {
  const { codeHost } = context;
  if (hasFeatures(codeHost, "recentWorkflowRuns")) await readDue(context, codeHost, reads);
  if (!isBoardStopping()) await lookAtWaiting(context);
}

/**
 * List each repository of `context`'s board that is due, through `reads`, and keep the others as they were.
 * @param context the board
 * @param codeHost the board's code host, which lists workflow runs
 * @param reads what the sweep reads beside the code host
 */
async function readDue(context: PoolContext, codeHost: RunLister, reads: ScheduledReads): Promise<void> {
  const { settings: { stateDir }, now } = context;
  const path = scheduledRunsPath(stateDir);
  const before = loadScheduledRuns(path);
  const at = now();
  const after = Object.fromEntries(await inTurn(await reads.repositories(context), async (repository) =>
    [repository, await recordOf({ ctx: context, codeHost, repository }, before[repository], at)] as const));
  if (!isBoardStopping()) keepListed(context, before, after);
}

/**
 * Write what the listings of the board of `context` found (`after`), over the record as it was `before`, when it says something new.
 * @param context the board whose listings were read
 * @param before the record as it was
 * @param after what the listings found
 */
function keepListed(context: PoolContext, before: ScheduledRunsRecord, after: ScheduledRunsRecord): void {
  const { settings: { stateDir } } = context;
  forgetUnserved(context, Object.keys(after));
  if (JSON.stringify(after) === JSON.stringify(before)) return;
  saveScheduledRuns(scheduledRunsPath(stateDir), after);
  setSignals(stateDir, "scheduled-runs", signalsOf(after));
}

/**
 * The record of the repository of `read` at the time `at`: the one `known`, until its listing is due again.
 * @param read the repository, and what it is read with
 * @param known what is remembered of the repository, if anything
 * @param at the time (ms)
 */
async function recordOf(read: RepositoryRead, known: RepositoryRecord | undefined, at: number): Promise<RepositoryRecord> {
  if (known !== undefined && at - known.listedAt < READ_EVERY_MS) return known;
  const checkedAt = known?.checkedAt;
  const isCheckDue = checkedAt === undefined || at - checkedAt >= CHECK_EVERY_MS;
  const before = known?.workflows ?? {};
  const workflows = await workflowsOf(read, before, isCheckDue ? {} : before);
  return { listedAt: at, checkedAt: isCheckDue ? at : checkedAt, workflows };
}

/** What `read` answers for each of `items`, one at a time, so a board's reads do not all go out at once. */
async function inTurn<Item, Answer>(items: readonly Item[], read: ItemRead<Item, Answer>): Promise<Answer[]> {
  const answers: Answer[] = [];
  for (const item of untilStop(items)) answers.push(await read(item));
  return answers;
}

/**
 * The workflows of the repository of `read` after its listing, over those `known`, checking again each red one that differs from `checked`; those `known` when it cannot be listed.
 * @param read the repository, and what it is read with
 * @param known what is remembered of the workflows
 * @param checked the red workflows last checked against their file and standing
 */
async function workflowsOf(read: RepositoryRead, known: Readonly<Record<string, WorkflowRecord>>, checked: Readonly<Record<string, WorkflowRecord>>): Promise<Readonly<Record<string, WorkflowRecord>>> {
  const listed = await attemptAsync(() => read.codeHost.recentWorkflowRuns(read.repository, RUNS_READ, "schedule"));
  noteListing(read, listed.ok ? listed.value : null);
  if (!listed.ok || listed.value === null) return known;
  const runs = listed.value;
  const unscheduled = await forgetUnscheduledWaits(read);
  const isWaiting = await waitingRuns(read.ctx, read.repository, runs.filter(({ workflow }) => !unscheduled.has(workflow)));
  return confirmed(read, judged(known, runs.filter((run) => !isWaiting(run))), checked);
}

/** Tells the rule of repeated reads of `ctx` (the `context`) whether the scheduled runs of `repository` were listed: `runs` is null when they were not. */
function noteListing({ ctx: context, repository }: RepositoryRead, runs: readonly WorkflowRunBrief[] | null): void {
  const key = `scheduled ${repository}`;
  if (runs !== null) return readAnswered(context, key);
  readMissed(context, { key, service: "github", everyMs: READ_EVERY_MS, words: `scheduled runs: the scheduled runs of ${repository} could not be listed, so what was found of it stands until the next read`, undone: "scheduled runs that failed are not looked for" });
}

/**
 * Forget, from the board and by what the code host says of the repository, what waits for a workflow of the repository of `read` that can start no further scheduled run, and answer those workflows: their listed runs are not waited for again.
 * @param read the repository, and what it is read with
 * @param read.ctx the board the waits are on
 * @param read.codeHost the code host the workflows are read from
 * @param read.repository the repository whose waits are forgotten
 */
async function forgetUnscheduledWaits({ ctx: context, codeHost, repository }: RepositoryRead): Promise<ReadonlySet<string>> {
  const kept = keptWorkflows(context, repository);
  if (kept.length === 0) return new Set();
  const declared = await declaredBy(codeHost, repository, kept.map((workflow) => ({ workflow })));
  const unscheduled = new Set(kept.filter((workflow) => isUnscheduled(declared.get(workflow))));
  forgetWorkflows(context, repository, unscheduled);
  return unscheduled;
}

/**
 * `workflows` of the repository of `read` with each red one checked against its file and its standing: dropped, cleared, or kept with its error lines. One that stands as it did when `checked` is left as it is.
 */
async function confirmed(read: RepositoryRead, workflows: Readonly<Record<string, WorkflowRecord>>, checked: Readonly<Record<string, WorkflowRecord>>): Promise<Record<string, WorkflowRecord>> {
  const isToCheck = (path: string, record: WorkflowRecord): record is RedWorkflow => isRed(record) && JSON.stringify(record) !== JSON.stringify(checked[path]);
  const red = Object.entries(workflows).filter(([workflow, record]) => isToCheck(workflow, record)).map(([workflow]) => ({ workflow }));
  const declared = await declaredBy(read.codeHost, read.repository, red);
  const after = await inTurn(Object.entries(workflows), async ([path, record]) => {
    if (!isToCheck(path, record)) return [[path, record] as const];
    return isUnscheduled(declared.get(path)) ? [] : [[path, await checkedStanding(read, path, record)] as const];
  });
  return Object.fromEntries(after.flat());
}

/** Whether a workflow file, by the events it `declared`, can start no further scheduled run: it is gone, or names no `schedule`. A file that could not be told of is not. PURE. */
const isUnscheduled = (declared: DeclaredIn | undefined): boolean => declared === "missing" || (declared !== undefined && !isUnreadable(declared) && !declared.has("schedule"));

/** The record of the workflow at `path`, `red` until now, by how it stands on the default branch of the repository of `read`: a pass of any run clears it. */
async function checkedStanding(read: RepositoryRead, path: string, red: RedWorkflow): Promise<WorkflowRecord> {
  const standing = await standingOf(read, path.slice(path.lastIndexOf("/") + 1));
  if (standing?.kind === "green") return { clearedRun: red.scheduledRun, clearedAt: red.scheduledAt };
  return standing?.kind === "failed" ? withFailedRun(read.codeHost, red, standing) : red;
}

/** `red` showing the `failed` run of its standing, with that run's lines read through `codeHost`. Lines of the same run already held stay when its log cannot be read this time. */
async function withFailedRun(codeHost: CodeHost, red: RedWorkflow, failed: FailedStanding): Promise<RedWorkflow> {
  const lines = await errorLinesOf(codeHost, failed.jobs[0]);
  if (lines === null && failed.runId === red.shownRun) return red;
  return { ...red, shownRun: failed.runId, ...(lines ?? { firstError: null, errorLines: [] }) };
}

/** How `workflow` (a file name) of `repository` stands, read through `codeHost`, or null when the host cannot say. */
async function standingOf({ codeHost, repository }: RepositoryRead, workflow: string): Promise<WorkflowStanding | null> {
  try {
    return await codeHost.readWorkflowStanding?.(repository, workflow) ?? null;
  } catch {
    return null;
  }
}

/** The first and last error lines of the log of `job`, read through `codeHost`, or null when there is no job or log to read. */
async function errorLinesOf(codeHost: CodeHost, job: QueueFailureJob | undefined): Promise<Pick<RedWorkflow, "firstError" | "errorLines"> | null> {
  const text = job === undefined ? null : await readLogOrNull(codeHost, job.detailsUrl);
  if (text === null) return null;
  const first = firstErrorLine(text);
  return { firstError: "line" in first ? first.line : null, errorLines: errorLinesOfLog(text).slice(-MAX_LINES) };
}

/**
 * The log at `url`, or null when it cannot be read.
 * @param codeHost the code host the log is read from
 * @param url the address of the log
 */
async function readLogOrNull(codeHost: CodeHost, url: string): Promise<string | null> {
  try {
    return await codeHost.readCheckLog(url);
  } catch {
    return null;
  }
}

/** One signal for each red workflow of `record`. PURE. */
export const signalsOf = (record: ScheduledRunsRecord): BoardSignal[] => redWorkflows(record).map(({ repository, path, red }) => {
  const reason = `${repository} ${red.name} (${path}) has been red on its schedule since ${new Date(red.since).toISOString()}: ${red.firstError ?? UNREAD_LINE} (${runAddress(repository, red.shownRun)})`;
  return { kind: KIND, key: null, reason, since: red.since, act: ACT, target: `${repository}:${path}` };
});
