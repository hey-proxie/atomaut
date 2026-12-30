// @ts-check
/**
 * The failed runs of a branch's workflow and the settled stacked pull requests, as the code host says them, for the checks that watch them.
 */
import type { BranchCiRun } from "../../../plugins/contracts/code-host.ts";
import type { StackSettle } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { messageOf } from "../../pool/pool-state.ts";
import { readAnswered, readMissed, readsOf } from "../../repeated-reads/board-reads.ts";
import type { ChecksFile } from "../checks.ts";
import { watchedCiHistories, watchedStackMerges } from "../observe/event-checks.ts";
import { stackSettlesSaid } from "../observe/stack-settles-read.ts";
import type { Sighting } from "../observe/watch-model.types.ts";
import type { CiWatch, Installed, ReadRun, RememberCiRunRequest } from "../sweep.types.ts";
import { memoryOf } from "./memory.ts";

/** The most recent runs of a branch whose conclusion the sweep reads for a `ci-history` watch. */
const CI_RUNS_READ = 20;

/** A branch's workflow runs are listed at most this often: the listing is one call to the code host for each watch, each minute. */
const BRANCH_RUNS_EVERY_MS = 5 * 60_000;

/**
 * The key a `ci-history` watch's failures are held under.
 *
 * @param repository the repository the watch names
 * @param workflow the workflow the watch names
 * @param branch the branch the watch names, if any
 */
export const ciKey = (repository: string, workflow: string, branch: string | undefined): string => JSON.stringify([repository, workflow, branch]);

export async function ciFailuresOf(context: PoolContext, file: ChecksFile, isChangeInstalled: Installed): Promise<Map<string, readonly Sighting[] | null>> {
  const failures = new Map<string, readonly Sighting[] | null>();
  for (const { repository, workflow, branch } of watchedCiHistories(file, isChangeInstalled)) failures.set(ciKey(repository, workflow, branch), await ciFailuresSaid({ context, repository, workflow, branch }));
  return failures;
}

export async function stacksOf(context: PoolContext, file: ChecksFile, isChangeInstalled: Installed): Promise<Map<string, readonly StackSettle[] | null>> {
  const { codeHost, now } = context;
  const stacks = new Map<string, readonly StackSettle[] | null>();
  for (const { repository, since } of watchedStackMerges(file, now(), isChangeInstalled)) stacks.set(repository, await stackSettlesSaid({ codeHost, kept: memoryOf(context).stacks, now, reads: readsOf(context) }, repository, since));
  return stacks;
}

/**
 * {@link ciFailures}, with a read that failed said and read as no sighting the host could give.
 *
 * @param watch the pool's context, and the repository, workflow and branch whose runs are read
 */
async function ciFailuresSaid(watch: CiWatch): Promise<readonly Sighting[] | null> {
  const { context, repository, workflow, branch } = watch;
  const key = `after-merge-runs ${ciKey(repository, workflow, branch)}`;
  try {
    return await answeredSightings(watch, key);
  } catch (error) {
    readMissed(context, { key, service: "github", words: `the code host's runs of ${repository} could not be read for the After-merge checks that watch them: ${messageOf(error)}`, undone: "After-merge checks that watch runs or stacks stay open" });
    return null;
  }
}

/** {@link ciFailures} of `watch`, telling the rule of repeated reads that the read counted under `key` answered. */
async function answeredSightings(watch: CiWatch, key: string): Promise<readonly Sighting[] | null> {
  const sightings = await ciFailures(watch);
  if (sightings !== null) readAnswered(watch.context, key);
  return sightings;
}

/** The failed runs of the workflow `workflow` of `repository`'s branch, as sightings, through the code host's two optional reads of a run; null when the host reads neither. A completed run is read once.
 *
 * @param watch the pool's context, and the repository, workflow and branch whose runs are read
 */
async function ciFailures(watch: CiWatch): Promise<readonly Sighting[] | null> {
  const { context, repository, branch = "main" } = watch;
  const { codeHost } = context;
  if (codeHost.readBranchCi === undefined || codeHost.readCiRun === undefined) return null;
  const runs = await branchRuns(context, repository, branch);
  if (runs === null) return null;
  return failedSightings(watch, runs);
}

async function failedSightings(watch: CiWatch, runs: readonly BranchCiRun[]): Promise<Sighting[] | null> {
  const sightings: Sighting[] = [];
  const completed = runs.filter((each) => each.status === "completed").slice(0, CI_RUNS_READ);
  for await (const failures of failuresOfEach(watch, completed)) {
    if (failures === null) return null;
    sightings.push(...failures);
  }
  return sightings;
}

/** The named failures of each of `runs` on the branch `watch` follows, or null for one that cannot be read. A run is read only when it is asked for, so none is read after the caller stops. */
async function* failuresOfEach(watch: CiWatch, runs: readonly BranchCiRun[]): AsyncGenerator<Sighting[] | null> {
  const { context, repository, workflow, branch } = watch;
  const { codeHost } = context;
  for (const run of runs) {
    const read = await rememberCiRun({ codeHost, repository, run, branch, known: memoryOf(context).runs });
    yield read === null ? null : namedFailures(read, workflow);
  }
}

function namedFailures(read: ReadRun, workflow: string): Sighting[] {
  return read.failure !== null && read.name.toLowerCase().includes(workflow.toLowerCase()) ? [read.failure] : [];
}

async function rememberCiRun({ codeHost, repository, run, branch = "main", known }: RememberCiRunRequest): Promise<ReadRun | null> {
  const { readCiRun } = codeHost;
  if (readCiRun === undefined) return null;
  const key = `${repository}#${run.id}`;
  const kept = known.get(key);
  if (kept !== undefined) return kept;
  const ci = await readCiRun(repository, run.id);
  if (ci === null) return null;
  const read = { name: ci.name, failure: ci.conclusion === "failure" ? { id: key, at: Date.parse(run.createdAt), text: `${ci.name} run ${ci.url} failed on ${branch}` } : null };
  known.set(key, read);
  return read;
}

/**
 * The workflow runs of a branch, kept for {@link BRANCH_RUNS_EVERY_MS}; null when the host could not list them.
 *
 * @param context the pool's context
 * @param repository the repository whose runs are listed
 * @param branch the branch whose runs are listed
 */
async function branchRuns(context: PoolContext, repository: string, branch: string): Promise<readonly BranchCiRun[] | null> {
  const kept = memoryOf(context).branches;
  const key = `${repository}@${branch}`;
  const held = kept.get(key);
  if (held !== undefined && context.now() - held.at < BRANCH_RUNS_EVERY_MS) return held.runs;
  const runs = (await context.codeHost.readBranchCi?.(repository, branch, new Map())) ?? null;
  if (runs !== null) kept.set(key, { at: context.now(), runs });
  return runs;
}
