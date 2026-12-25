/**
 * module: the newest scheduled run of each workflow when it may hold a job no runner took (HEY-394): while it waits it is not a red workflow and no fix ticket is asked for. The waits known already are looked at on every board-signals
 * pass, since the listing comes only every ten minutes.
 */
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import { isFollowedPull } from "../followed-pulls/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forget, lookAtRun, recordsOf, writeUnacquiredSignals } from "../unacquired-jobs/look.ts";
import { recordKey } from "../unacquired-jobs/store.ts";
import type { HeldCheck, KeptPullRun, RunWaits } from "./unacquired.types.ts";
import type { UnacquiredRecord } from "../unacquired-jobs/store.types.ts";

const ENDED_RED: ReadonlySet<string> = new Set(["failure", "cancelled"]);

/**
 * Look again at each scheduled run of `context` that waits, and forget what is kept of a pull request no run holds and nobody follows: merged, closed, dismissed or let go.
 * @param context the board
 */
export async function lookAtWaiting(context: PoolContext): Promise<void> {
  const records = Object.values(recordsOf(context) ?? {});
  if (records.length === 0) return;
  for (const record of records) await lookAgain(context, record);
  writeUnacquiredSignals(context.settings.stateDir);
}

/**
 * {@link lookAtWaiting} of one record of `context`: the run `runId` of `repository`, of the pull request `pull` or of a schedule. A scheduled run out of tries is read again only with its listing, as `view` says it is.
 * @param context the board
 * @param record the kept record to look at again
 * @param record.repository the repository the record is for
 * @param record.pull the pull request the record is for, when it is one
 * @param record.runId the run the record is for
 * @param record.view the view the record is read with
 */
async function lookAgain(context: PoolContext, { pull, repository, runId, view }: UnacquiredRecord): Promise<void> {
  if (pull !== null) return forgetUnwatched(context, { pull, repository, runId });
  if (view?.state !== "spent") await lookAtRun(context, { repository, runId, pull });
}

function forgetUnwatched(context: PoolContext, { pull, repository, runId }: KeptPullRun): void {
  if (!isStillWatched(context, pull)) forget(context, recordKey(repository, runId));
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
 * The runs among the listed scheduled `runs` of `repository` that are not yet a red workflow's: for each workflow whose newest run the board of `context` holds for a machine, that run and those before it that did not pass.
 * Only that newest run is ever rerun, and what is kept of any other is forgotten.
 * @param context the board
 * @param repository the repository the runs are of
 * @param runs the listed scheduled runs of the repository
 */
export async function waitingRuns(context: PoolContext, repository: string, runs: readonly WorkflowRunBrief[]): Promise<RunWaits> {
  const newest = newestOfEach(runs, new Set(scheduledRecords(context).map(({ runId }) => runId)));
  forgetOthers(context, repository, newest);
  const held = new Map<string, number>();
  for (const run of newest.values()) await addHeld(context, { repository, run, held });
  return ({ workflow, conclusion, createdAt }) => conclusion !== "success" && createdAt <= (held.get(workflow) ?? -Infinity);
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
 * Forget each scheduled run of `repository` kept on `context` that is not the `newest` of its workflow.
 * @param context the board
 * @param repository the repository whose runs are looked at
 * @param newest the newest run of each workflow
 */
function forgetOthers(context: PoolContext, repository: string, newest: ReadonlyMap<string, WorkflowRunBrief>): void {
  const isOther = (record: UnacquiredRecord): boolean => record.repository === repository && newest.get(record.workflow)?.runId !== record.runId;
  const others = scheduledRecords(context).filter(isOther);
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
