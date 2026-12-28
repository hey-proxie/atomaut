/**
 * module: the newest scheduled run of each workflow when it may hold a job no runner took (HEY-394): while it waits it is not a red workflow and no fix ticket is asked for. The waits known already are looked at on every board-signals
 * pass, since the listing comes only every ten minutes. A MISS, a run that used up the tries (HEY-556), is kept until a newer scheduled run of its workflow gets its machine.
 */
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isFollowedPull } from "../followed-pulls/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forget, lookAtRun, machinesGiven, recordsOf, writeUnacquiredSignals } from "../unacquired-jobs/look.ts";
import { missesByWorkflow } from "../unacquired-jobs/misses.ts";
import { recordKey } from "../unacquired-jobs/store.ts";
import type { UnacquiredRecord } from "../unacquired-jobs/store.types.ts";
import type { HeldCheck, RunWaits, WorkflowMisses } from "./unacquired.types.ts";

const ENDED_RED: ReadonlySet<string> = new Set(["failure", "cancelled"]);
/** The conclusions of a run that can have got its machine: a cancelled or skipped one says nothing. */
const SETTLING: ReadonlySet<string> = new Set(["success", "failure", "timed_out"]);
/** How many misses of a workflow are kept: an item names no more. */
const MISSES_KEPT = 2;

/**
 * Look again at each scheduled run of `context` that waits, and at each run out of tries, so that its item goes once its newest attempt is queued, running or passed (HEY-556). Forget what is kept of a pull request no run holds and nobody
 * follows: merged, closed, dismissed or let go.
 * @param context the board
 */
export async function lookAtWaiting(context: PoolContext): Promise<void> {
  const records = Object.values(recordsOf(context) ?? {});
  if (records.length === 0) return;
  for (const record of records) await lookAgain(context, record);
  writeUnacquiredSignals(context.settings.stateDir);
}

/**
 * {@link lookAtWaiting} of one record of `context`: the run `runId` of `repository`, of the pull request `pull` or of a schedule. A pull request's run that still waits is looked at by its feedback's own reads.
 * @param context the board
 * @param record the kept record to look at again
 * @param record.repository the repository the record is for
 * @param record.pull the pull request the record is for, when it is one
 * @param record.runId the run the record is for
 * @param record.view how the run stood at the last look
 */
async function lookAgain(context: PoolContext, { pull, repository, runId, view }: UnacquiredRecord): Promise<void> {
  if (pull !== null && !isStillWatched(context, pull)) return forget(context, recordKey(repository, runId));
  if (pull === null || view?.state === "spent") await lookAtRun(context, { repository, runId, pull });
}

const isStillWatched = (context: PoolContext, url: string): boolean =>
  isFollowedPull(context.settings.stateDir, url) || context.store.get().entries.some((entry) => openPulls(entry).some((pull) => isSamePull(pull.url, url)));

/**
 * Forget each scheduled run kept on `context` of a repository not among those `served`. An empty list is taken as not known.
 * @param context the board
 * @param served the repositories that are still served
 */
export function forgetUnserved(context: PoolContext, served: readonly string[]): void {
  if (served.length === 0) return;
  const unserved = scheduledRecords(context).filter((record) => !served.includes(record.repository));
  for (const { repository, runId } of unserved) forget(context, recordKey(repository, runId));
}

const scheduledRecords = (context: PoolContext): UnacquiredRecord[] => Object.values(recordsOf(context) ?? {}).filter(({ pull }) => pull === null);

/**
 * The runs among the listed scheduled `runs` of `repository` that are not a red workflow's: each miss and those before it that did not pass, and for each workflow whose newest run the board of `context` holds for a machine, that run and those before it that did not pass.
 * A miss that a newer red run settles is left out of this listing too, or it would be read as the start of that red spell. Only that newest run is ever rerun. Beside it, what is kept of any run but the newest misses is forgotten, as is each miss that a newer run settles.
 * @param context the board
 * @param repository the repository the runs are of
 * @param runs the listed scheduled runs of the repository
 */
export async function waitingRuns(context: PoolContext, repository: string, runs: readonly WorkflowRunBrief[]): Promise<RunWaits> {
  const newest = newestOfEach(runs, new Set(scheduledRecords(context).map(({ runId }) => runId)));
  forgetOthers(context, repository, newest);
  const held = new Map<string, number>();
  for (const run of newest.values()) await addHeld(context, { repository, run, held });
  const missedBeforeSettling = newestMissOfEach(context, repository);
  await settleMisses(context, repository, runs);
  return ({ runId, workflow, conclusion, createdAt }) =>
    conclusion !== "success" && (runId <= (missedBeforeSettling.get(workflow) ?? -Infinity) || createdAt <= (held.get(workflow) ?? -Infinity));
}

/** The run id of the newest miss of each workflow of `repository` on `context`. */
function newestMissOfEach(context: PoolContext, repository: string): ReadonlyMap<string, number> {
  const ofRepository = scheduledRecords(context).filter((record) => record.repository === repository);
  return new Map(missesByWorkflow(ofRepository).map((misses) => [misses[0].workflow, misses.at(-1)!.runId]));
}

/**
 * Forget each miss of `repository` on `context` that the listed `runs` settle.
 * @param context the board
 * @param repository the repository the runs are of
 * @param runs the listed scheduled runs of the repository
 */
async function settleMisses(context: PoolContext, repository: string, runs: readonly WorkflowRunBrief[]): Promise<void> {
  const ofRepository = scheduledRecords(context).filter((record) => record.repository === repository);
  for (const misses of missesByWorkflow(ofRepository)) await settleWorkflow(context, { repository, misses, runs });
}

/**
 * Forget the `misses` of one workflow, oldest first, that are settled: each whose own run is now listed as passed, and each older than the newest listed run that got its machine.
 * @param context the board
 * @param workflowMisses the misses, their repository and its listed runs
 * @param workflowMisses.repository the repository of the workflow
 * @param workflowMisses.misses the workflow's misses, oldest first
 * @param workflowMisses.runs the listed scheduled runs of the repository
 */
async function settleWorkflow(context: PoolContext, { repository, misses, runs }: WorkflowMisses): Promise<void> {
  const passed = new Set(runs.filter(({ conclusion }) => conclusion === "success").map(({ runId }) => runId));
  const settledBelow = await newestWithMachine(context, { repository, misses, runs });
  const settled = misses.filter(({ runId }) => passed.has(runId) || runId < settledBelow);
  for (const { runId } of settled) forget(context, recordKey(repository, runId));
}

/**
 * The id of the newest listed run after the oldest of the `misses` that got its machine, or 0 for none.
 * @param context the board
 * @param workflowMisses the misses, their repository and its listed runs
 */
async function newestWithMachine(context: PoolContext, workflowMisses: WorkflowMisses): Promise<number> {
  for (const run of newerRuns(workflowMisses)) {
    if (await hasGotMachine(context, workflowMisses, run)) return run.runId;
  }
  return 0;
}

/** The listed `runs` of the workflow of `misses` that are newer than its oldest miss and can have got a machine, newest first. */
function newerRuns({ misses, runs }: WorkflowMisses): WorkflowRunBrief[] {
  const [{ workflow, runId: oldest }] = misses;
  const newer = runs.filter((run) => run.workflow === workflow && run.runId > oldest && run.conclusion !== null && SETTLING.has(run.conclusion));
  return newer.toSorted((a, b) => b.runId - a.runId);
}

/**
 * Whether `run` got its machine. One that passed did; a failed or timed-out one did when a missed job ran in it, and it holds none that did not. A miss's own run is not asked about.
 * @param context the board
 * @param workflowMisses the misses and their repository
 * @param workflowMisses.repository the repository of the workflow
 * @param workflowMisses.misses the workflow's misses
 * @param run the listed run
 */
async function hasGotMachine(context: PoolContext, { repository, misses }: WorkflowMisses, run: WorkflowRunBrief): Promise<boolean> {
  if (run.conclusion === "success") return true;
  if (misses.some(({ runId }) => runId === run.runId)) return false;
  const given = await machinesGiven(context, { repository, runId: run.runId });
  const missedJobs = new Set(misses.flatMap(({ jobs }) => jobs));
  return given?.some((name) => missedJobs.has(name)) === true;
}

/**
 * The newest scheduled run of each workflow among `runs` that has ended or is `kept`: one still going, and not a rerun of ours, says nothing yet.
 * @param runs the listed runs
 * @param kept the run ids the board keeps
 */
function newestOfEach(runs: readonly WorkflowRunBrief[], kept: ReadonlySet<number>): ReadonlyMap<string, WorkflowRunBrief> {
  const saying = runs.filter(({ event, conclusion, runId }) => event === "schedule" && (conclusion !== null || kept.has(runId)));
  return new Map(saying.toSorted((a, b) => a.createdAt - b.createdAt).map((run) => [run.workflow, run]));
}

/**
 * Note in `held` when `run` of `repository` was created, if it ended red or is under way again and the board of `context` holds it.
 * @param context the board
 * @param check what to look at: the repository, the run, and the times of the runs held so far
 * @param check.repository the repository of the run
 * @param check.run the run to look at
 * @param check.held the times of the runs held so far
 */
async function addHeld(context: PoolContext, { repository, run, held }: HeldCheck): Promise<void> {
  const { runId, workflow, conclusion, createdAt } = run;
  if (conclusion !== null && !ENDED_RED.has(conclusion)) return;
  const looked = await lookAtRun(context, { repository, runId, pull: null, workflow });
  if (looked.isHeld) held.set(workflow, createdAt);
}

/**
 * Forget each scheduled run of `repository` kept on `context` that is neither the `newest` of its workflow nor one of its newest misses. A miss stays when the listing no longer holds its workflow: a quiet one falls out of it.
 * @param context the board
 * @param repository the repository whose runs are looked at
 * @param newest the newest run of each workflow
 */
function forgetOthers(context: PoolContext, repository: string, newest: ReadonlyMap<string, WorkflowRunBrief>): void {
  const records = scheduledRecords(context).filter((record) => record.repository === repository);
  const misses = new Set(missesByWorkflow(records).flatMap((each) => each.slice(-MISSES_KEPT)));
  const others = records.filter((record) => !misses.has(record) && newest.get(record.workflow)?.runId !== record.runId);
  for (const { runId } of others) forget(context, recordKey(repository, runId));
}

/**
 * Forget the scheduled runs of `repository` kept on `context` for one of the `workflows`, which can start no further scheduled run.
 * @param context the board
 * @param repository the repository whose runs are forgotten
 * @param workflows the workflows whose runs are forgotten
 */
export function forgetWorkflows(context: PoolContext, repository: string, workflows: ReadonlySet<string>): void {
  const forgotten = scheduledRecords(context).filter((record) => record.repository === repository && workflows.has(record.workflow));
  for (const { runId } of forgotten) forget(context, recordKey(repository, runId));
}

/**
 * The workflows of `repository` that a run is kept of on `context`.
 * @param context the board
 * @param repository the repository whose kept records are asked about
 */
export const keptWorkflows = (context: PoolContext, repository: string): readonly string[] => scheduledRecords(context).filter((record) => record.repository === repository).map(({ workflow }) => workflow);
