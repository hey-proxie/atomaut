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
import { recordKey, type UnacquiredRecord } from "../unacquired-jobs/store.ts";

const ENDED_RED: ReadonlySet<string> = new Set(["failure", "cancelled"]);

/** Look again at each scheduled run of `ctx` that waits, and forget what is kept of a pull request no run holds and nobody follows: merged, closed, dismissed or let go. */
export async function lookAtWaiting(ctx: PoolContext): Promise<void> {
  const records = Object.values(recordsOf(ctx) ?? {});
  if (records.length === 0) return;
  for (const record of records) await lookAgain(ctx, record);
  writeUnacquiredSignals(ctx.settings.stateDir);
}

/** {@link lookAtWaiting} of one record of `ctx`: the run `runId` of `repository`, of the pull request `pull` or of a schedule. */
async function lookAgain(ctx: PoolContext, { pull, repository, runId }: UnacquiredRecord): Promise<void> {
  if (pull === null) await lookAtRun(ctx, { repository, runId, pull });
  else if (!isStillWatched(ctx, pull)) forget(ctx, recordKey(repository, runId));
}

const isStillWatched = (ctx: PoolContext, url: string): boolean =>
  isFollowedPull(ctx.settings.stateDir, url) || ctx.store.get().entries.some((entry) => openPulls(entry).some((pull) => samePull(pull.url, url)));

/** The ids of the runs of `repository` among `runs` that the board of `ctx` holds for a machine; only the newest scheduled run of each workflow can be one, and what is kept of an older one is forgotten. */
export async function heldScheduledRuns(ctx: PoolContext, repository: string, runs: readonly WorkflowRunBrief[]): Promise<ReadonlySet<number>> {
  const newest = newestOfEach(runs);
  forgetOlder(ctx, repository, newest);
  const held = new Set<number>();
  for (const run of newest.values()) await addHeld(ctx, { repository, run, held });
  return held;
}

/** The newest scheduled run of each workflow among `runs`. */
function newestOfEach(runs: readonly WorkflowRunBrief[]): ReadonlyMap<string, WorkflowRunBrief> {
  const oldestFirst = runs.filter(({ event }) => event === "schedule").sort((a, b) => a.createdAt - b.createdAt);
  return new Map(oldestFirst.map((run) => [run.workflow, run]));
}

/** Add `run` of `repository` to `held` when it ended red and the board of `ctx` holds it. */
async function addHeld(ctx: PoolContext, { repository, run, held }: Readonly<{ repository: string; run: WorkflowRunBrief; held: Set<number> }>): Promise<void> {
  const { runId, workflow, conclusion } = run;
  if (!ENDED_RED.has(conclusion ?? "")) return;
  const looked = await lookAtRun(ctx, { repository, runId, pull: null, workflow }, conclusion!);
  if (looked.isHeld) held.add(runId);
}

/** Forget each scheduled run of `repository` kept on `ctx` whose workflow has another `newest` run. */
function forgetOlder(ctx: PoolContext, repository: string, newest: ReadonlyMap<string, WorkflowRunBrief>): void {
  const isOlder = ({ pull, repository: of, workflow, runId }: UnacquiredRecord): boolean => pull === null && of === repository && (newest.get(workflow)?.runId ?? runId) !== runId;
  for (const { runId } of Object.values(recordsOf(ctx) ?? {}).filter(isOlder)) forget(ctx, recordKey(repository, runId));
}
