// @ts-check
/**
 * module: the scheduled-runs source of the board's signals (HEY-342): a scheduled workflow that failed on a default branch, which turns no pull request red
 *
 * A newest run that waits for a machine from GitHub (HEY-394, `unacquired.ts`) is left out until it no longer does. At most once every {@link READ_EVERY_MS} for each repository the board serves, it makes one listing of that repository's scheduled runs (`recentWorkflowRuns` with the event `schedule`, contract 4.19), judges it (`judge.ts`), and
 * writes one `scheduled-run-failed` signal for each red workflow, which `needs_attention` lists. The fix ticket is asked for by the dependency sweep (`fix-request.ts`). Only for a workflow that is red are two further reads made:
 * its file (`readRepoPath`), to drop one that is gone or no longer scheduled, and its standing (`readWorkflowStanding`), since a push or a manual run that passed is not in the listing. A read that fails changes nothing.
 */
import { firstErrorLine } from "../../lib/first-error-line.ts";
import type { CodeHost, QueueFailureJob, WorkflowStanding } from "../../plugins/contracts/code-host.ts";
import { type BoardSignal, setSignals } from "../board-signals/store.ts";
import { errorLinesOfLog } from "../../ci/ci-log-lines.ts";
import { MAX_LINES } from "../dependency-updates/ticket-request.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log } from "../pool/pool-state.ts";
import { UNREAD_LINE } from "../release-runs/sweep.ts";
import type { DeclaredIn } from "../workflow-startups/detect.ts";
import { declaredBy, servedRepositories } from "../workflow-startups/sweep.ts";
import { judged } from "./judge.ts";
import { forgetUnserved, forgetWorkflows, keptWorkflows, lookAtWaiting, waitingRuns } from "./unacquired.ts";
import { isBoardStopping, untilStop } from "../pool/board-stop.ts";
import {
  isRed, loadScheduledRuns, type RedWorkflow, redWorkflows, type RepositoryRecord, runAddress, saveScheduledRuns, type ScheduledRunsRecord, scheduledRunsPath, type WorkflowRecord,
} from "./state.ts";

/** How often each repository's scheduled runs are listed. */
export const READ_EVERY_MS = 10 * 60 * 1000;
/** How often a workflow that is already red has its file and standing read again. */
export const CHECK_EVERY_MS = 60 * 60 * 1000;
/** How many of the newest scheduled runs are listed: one page. */
export const RUNS_READ = 100;
/** What acts on a signal. */
export const ACT = "the board asks for a fix ticket when tickets.fixRedMain is on; the next run of the workflow that passes on the default branch clears this";

const KIND = "scheduled-run-failed";

/** What the sweep reads beside the code host: the repositories the board serves (`owner/name`), and where a line is said. A test gives its own. */
export type ScheduledReads = Readonly<{ repositories: (ctx: PoolContext) => Promise<readonly string[]>; say: (line: string) => void }>;

/** The boards whose read is under way: a refresh that starts meanwhile leaves it to finish. */
const running = new WeakSet<PoolContext>();

/** Write the scheduled-runs record and signals of `ctx`'s board, when a repository's listing is due and no read is under way, from the repositories and through the log `reads` gives. */
export async function syncScheduledRuns(ctx: PoolContext, reads: ScheduledReads = { repositories: servedRepositories, say: log }): Promise<void> {
  if (running.has(ctx)) return;
  running.add(ctx);
  await look(ctx, reads).finally(() => running.delete(ctx));
}

/** The listings of `ctx`'s board that are due are read through `reads`, so an older run is forgotten before it is asked again; then the runs that wait for a machine are looked at, on every pass, so their waits hold. */
async function look(ctx: PoolContext, reads: ScheduledReads): Promise<void> {
  if (ctx.codeHost.recentWorkflowRuns !== undefined) await readDue(ctx, reads);
  if (!isBoardStopping()) await lookAtWaiting(ctx);
}

/** List each repository of `ctx`'s board that is due, through `reads`, and keep the others as they were. */
async function readDue(ctx: PoolContext, reads: ScheduledReads): Promise<void> {
  const { settings: { stateDir }, now } = ctx;
  const path = scheduledRunsPath(stateDir);
  const before = loadScheduledRuns(path);
  const at = now();
  const after = Object.fromEntries(await inTurn(await reads.repositories(ctx), async (repository) =>
    [repository, await recordOf({ ctx, codeHost: ctx.codeHost, say: reads.say, repository }, before[repository], at)] as const));
  if (!isBoardStopping()) keepListed(ctx, before, after);
}

/** Write what the listings of `ctx`'s board found (`after`), over the record as it was `before`, when it says something new. */
function keepListed(ctx: PoolContext, before: ScheduledRunsRecord, after: ScheduledRunsRecord): void {
  const { settings: { stateDir } } = ctx;
  forgetUnserved(ctx, Object.keys(after));
  if (JSON.stringify(after) === JSON.stringify(before)) return;
  saveScheduledRuns(scheduledRunsPath(stateDir), after);
  setSignals(stateDir, "scheduled-runs", signalsOf(after));
}

/** The record of the repository of `read` at the time `at`: the one `known`, until its listing is due again. */
async function recordOf(read: RepositoryRead, known: RepositoryRecord | undefined, at: number): Promise<RepositoryRecord> {
  if (known !== undefined && at - known.listedAt < READ_EVERY_MS) return known;
  const checkedAt = known?.checkedAt;
  const isCheckDue = checkedAt === undefined || at - checkedAt >= CHECK_EVERY_MS;
  const before = known?.workflows ?? {};
  const workflows = await workflowsOf(read, before, isCheckDue ? {} : before);
  return { listedAt: at, checkedAt: isCheckDue ? at : checkedAt, workflows };
}

/** What `read` answers for each of `items`, one at a time, so a board's reads do not all go out at once. */
async function inTurn<Item, Answer>(items: readonly Item[], read: (item: Item) => Promise<Answer>): Promise<Answer[]> {
  const answers: Answer[] = [];
  for (const item of untilStop(items)) answers.push(await read(item));
  return answers;
}

/** What one repository is read with. */
type RepositoryRead = Readonly<{ ctx: PoolContext; codeHost: CodeHost; say: ScheduledReads["say"]; repository: string }>;

/** The workflows of the repository of `read` after its listing, over those `known`, checking again each red one that differs from `checked`; those `known` when it cannot be listed. */
async function workflowsOf(read: RepositoryRead, known: Readonly<Record<string, WorkflowRecord>>, checked: Readonly<Record<string, WorkflowRecord>>): Promise<Readonly<Record<string, WorkflowRecord>>> {
  const runs = await read.codeHost.recentWorkflowRuns!(read.repository, RUNS_READ, "schedule").catch(() => null);
  if (runs === null) {
    if (!isBoardStopping()) read.say(`scheduled runs: the scheduled runs of ${read.repository} could not be listed, so what was found of it stands until the next read`);
    return known;
  }
  const unscheduled = await forgetUnscheduledWaits(read);
  const isWaiting = await waitingRuns(read.ctx, read.repository, runs.filter(({ workflow }) => !unscheduled.has(workflow)));
  return confirmed(read, judged(known, runs.filter((run) => !isWaiting(run))), checked);
}

/** Forget, from `ctx` and by what `codeHost` says of `repository`, what waits for a workflow of the repository of `read` that can start no further scheduled run, and answer those workflows: their listed runs are not waited for again. */
async function forgetUnscheduledWaits({ ctx, codeHost, repository }: RepositoryRead): Promise<ReadonlySet<string>> {
  const kept = keptWorkflows(ctx, repository);
  if (kept.length === 0) return new Set();
  const declared = await declaredBy(codeHost, repository, kept.map((workflow) => ({ workflow })));
  const unscheduled = new Set(kept.filter((workflow) => isUnscheduled(declared.get(workflow))));
  forgetWorkflows(ctx, repository, unscheduled);
  return unscheduled;
}

/**
 * `workflows` of the repository of `read` with each red one checked against its file and its standing: dropped, cleared, or kept with its error lines. One that stands as it did when `checked` is left as it is.
 */
async function confirmed(read: RepositoryRead, workflows: Readonly<Record<string, WorkflowRecord>>, checked: Readonly<Record<string, WorkflowRecord>>): Promise<Record<string, WorkflowRecord>> {
  const isToCheck = (path: string, record: WorkflowRecord): record is RedWorkflow => isRed(record) && JSON.stringify(record) !== JSON.stringify(checked[path]);
  const red = Object.entries(workflows).flatMap(([workflow, record]) => (isToCheck(workflow, record) ? [{ workflow }] : []));
  const declared = await declaredBy(read.codeHost, read.repository, red);
  const after = await inTurn(Object.entries(workflows), async ([path, record]) => {
    if (!isToCheck(path, record)) return [[path, record] as const];
    return isUnscheduled(declared.get(path)) ? [] : [[path, await checkedStanding(read, path, record)] as const];
  });
  return Object.fromEntries(after.flat());
}

/** Whether a workflow file, by the events it `declared`, can start no further scheduled run: it is gone, or names no `schedule`. A file that could not be told of is not. PURE. */
const isUnscheduled = (declared: DeclaredIn | undefined): boolean => declared === "missing" || (declared !== undefined && declared !== null && !declared.has("schedule"));

/** The record of the workflow at `path`, `red` until now, by how it stands on the default branch of the repository of `read`: a pass of any run clears it. */
async function checkedStanding(read: RepositoryRead, path: string, red: RedWorkflow): Promise<WorkflowRecord> {
  const standing = await standingOf(read, path.slice(path.lastIndexOf("/") + 1));
  if (standing?.kind === "green") return { clearedRun: red.scheduledRun, clearedAt: red.scheduledAt };
  return standing?.kind === "failed" ? withFailedRun(read.codeHost, red, standing) : red;
}

/** `red` showing the `failed` run of its standing, with that run's lines read through `codeHost`. Lines of the same run already held stay when its log cannot be read this time. */
async function withFailedRun(codeHost: CodeHost, red: RedWorkflow, failed: Extract<WorkflowStanding, { kind: "failed" }>): Promise<RedWorkflow> {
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
  const text = job === undefined ? null : await codeHost.readCheckLog(job.detailsUrl).catch(() => null);
  if (text === null) return null;
  const first = firstErrorLine(text);
  return { firstError: "line" in first ? first.line : null, errorLines: errorLinesOfLog(text).slice(-MAX_LINES) };
}

/** One signal for each red workflow of `record`. PURE. */
export const signalsOf = (record: ScheduledRunsRecord): BoardSignal[] => redWorkflows(record).map(({ repository, path, red }) => {
  const reason = `${repository} ${red.name} (${path}) has been red on its schedule since ${new Date(red.since).toISOString()}: ${red.firstError ?? UNREAD_LINE} (${runAddress(repository, red.shownRun)})`;
  return { kind: KIND, key: null, reason, since: red.since, act: ACT, target: `${repository}:${path}` };
});
