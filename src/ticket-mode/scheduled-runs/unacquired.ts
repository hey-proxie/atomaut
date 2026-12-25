/**
 * module: the newest scheduled run of each workflow when it may hold a job no runner took (HEY-394): while it waits it is not a red workflow and no fix ticket is asked for. The waits known already are looked at on every board-signals
 * pass, since the listing comes only every ten minutes.
 */
import type { WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { samePull } from "../board-view/pull-url.ts";
import { isFollowedPull } from "../followed-pulls/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { forget, lookAtRun, recordsOf, writeUnacquiredSignals } from "../unacquired-jobs/look.ts";
import { recordKey } from "../unacquired-jobs/store.ts";
import type { UnacquiredRecord } from "../unacquired-jobs/store.types.ts";

const ENDED_RED: ReadonlySet<string> = new Set(["failure", "cancelled"]);

/** Look again at each scheduled run of `ctx` that waits, and forget what is kept of a pull request no run holds and nobody follows: merged, closed, dismissed or let go. */
export async function lookAtWaiting(ctx: PoolContext): Promise<void> {
  const records = Object.values(recordsOf(ctx) ?? {});
  if (records.length === 0) return;
  for (const record of records) await lookAgain(ctx, record);
  writeUnacquiredSignals(ctx.settings.stateDir);
}

/** {@link lookAtWaiting} of one record of `ctx`: the run `runId` of `repository`, of the pull request `pull` or of a schedule. A scheduled run out of tries is read again only with its listing, as `view` says it is. */
async function lookAgain(ctx: PoolContext, { pull, repository, runId, view }: UnacquiredRecord): Promise<void> {
  if (pull !== null) return forgetUnwatched(ctx, { pull, repository, runId });
  if (view?.state !== "spent") await lookAtRun(ctx, { repository, runId, pull });
}

function forgetUnwatched(ctx: PoolContext, { pull, repository, runId }: Readonly<{ pull: string; repository: string; runId: number }>): void {
  if (!isStillWatched(ctx, pull)) forget(ctx, recordKey(repository, runId));
}

const isStillWatched = (ctx: PoolContext, url: string): boolean =>
  isFollowedPull(ctx.settings.stateDir, url) || ctx.store.get().entries.some((entry) => openPulls(entry).some((pull) => samePull(pull.url, url)));

/** Forget each scheduled run kept on `ctx` of a repository not among those `served`. An empty list is taken as not known. */
export function forgetUnserved(ctx: PoolContext, served: readonly string[]): void {
  if (served.length === 0) return;
  for (const { repository, runId } of scheduledRecords(ctx).filter((record) => !served.includes(record.repository))) forget(ctx, recordKey(repository, runId));
}

const scheduledRecords = (ctx: PoolContext): UnacquiredRecord[] => Object.values(recordsOf(ctx) ?? {}).filter(({ pull }) => pull === null);

/**
 * The runs among the listed scheduled `runs` of `repository` that are not yet a red workflow's: for each workflow whose newest run the board of `ctx` holds for a machine, that run and those before it that did not pass.
 * Only that newest run is ever rerun, and what is kept of any other is forgotten.
 */
export async function waitingRuns(ctx: PoolContext, repository: string, runs: readonly WorkflowRunBrief[]): Promise<(run: WorkflowRunBrief) => boolean> {
  const newest = newestOfEach(runs, new Set(scheduledRecords(ctx).map(({ runId }) => runId)));
  forgetOthers(ctx, repository, newest);
  const held = new Map<string, number>();
  for (const run of newest.values()) await addHeld(ctx, { repository, run, held });
  return ({ workflow, conclusion, createdAt }) => conclusion !== "success" && createdAt <= (held.get(workflow) ?? -Infinity);
}

/** The newest scheduled run of each workflow among `runs` that has ended or is `kept`: one still going, and not a rerun of ours, says nothing yet. */
function newestOfEach(runs: readonly WorkflowRunBrief[], kept: ReadonlySet<number>): ReadonlyMap<string, WorkflowRunBrief> {
  const saying = runs.filter(({ event, conclusion, runId }) => event === "schedule" && (conclusion !== null || kept.has(runId)));
  return new Map(saying.sort((a, b) => a.createdAt - b.createdAt).map((run) => [run.workflow, run]));
}

/** Note in `held` when `run` of `repository` was created, if it ended red or is under way again and the board of `ctx` holds it. */
async function addHeld(ctx: PoolContext, { repository, run, held }: Readonly<{ repository: string; run: WorkflowRunBrief; held: Map<string, number> }>): Promise<void> {
  const { runId, workflow, conclusion, createdAt } = run;
  if (conclusion !== null && !ENDED_RED.has(conclusion)) return;
  const looked = await lookAtRun(ctx, { repository, runId, pull: null, workflow });
  if (looked.isHeld) held.set(workflow, createdAt);
}

/** Forget each scheduled run of `repository` kept on `ctx` that is not the `newest` of its workflow. */
function forgetOthers(ctx: PoolContext, repository: string, newest: ReadonlyMap<string, WorkflowRunBrief>): void {
  const isOther = (record: UnacquiredRecord): boolean => record.repository === repository && newest.get(record.workflow)?.runId !== record.runId;
  for (const { runId } of scheduledRecords(ctx).filter(isOther)) forget(ctx, recordKey(repository, runId));
}

/** Forget the scheduled runs of `repository` kept on `ctx` for one of the `workflows`, which can start no further scheduled run. */
export function forgetWorkflows(ctx: PoolContext, repository: string, workflows: ReadonlySet<string>): void {
  for (const { runId } of scheduledRecords(ctx).filter((record) => record.repository === repository && workflows.has(record.workflow))) forget(ctx, recordKey(repository, runId));
}

/** The workflows of `repository` that a run is kept of on `ctx`. */
export const keptWorkflows = (ctx: PoolContext, repository: string): readonly string[] => scheduledRecords(ctx).filter((record) => record.repository === repository).map(({ workflow }) => workflow);
