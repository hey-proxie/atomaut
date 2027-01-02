/** The repository's workflow runs: the trunk's on `main`, and the recently completed ones with their annotations. */
import { ifTheRepositoryHasIt } from "../absent.ts";
import type { RunAnswer } from "../answers.types.ts";
import { answerOf, isRunAnswer, isRunsAnswer, stillReading } from "../stall.ts";
import { asArray } from "./as-array.ts";
import { ANNOTATION_READS_PER_RUN, readRunAnnotations } from "./run-annotations.ts";
import type { CiRunsQuery, TrunkRunsQuery } from "./workflow-runs.types.ts";

const TRUNK_RUNS_WINDOW = 20;
const CI_RUNS_WINDOW = 20;

/**
 * Recent completed runs of every workflow, each with its annotations, for the `Resource not accessible` check. Only a FAILED or a CANCELLED run is asked for its
 * annotations, and a completed run's never change, so they are kept by run id and read once. A failed run whose annotations could not be read this
 * time THROWS rather than reading as "no annotation": a run unread is not a run clear, and a clear would send "cleared" for a thing nobody checked.
 * @param options the GitHub reads, the repository and the state directory
 * @param options.github the GitHub reads
 * @param options.repo the repository the runs are in
 * @param options.stateDir the directory the annotations cache is kept in
 */
export async function readCiRuns({ github, repo, stateDir }: CiRunsQuery): Promise<RunAnswer[]> {
  const body = await github.api(`repos/${repo}/actions/runs?status=completed&per_page=${CI_RUNS_WINDOW}`);
  const runs = runsOf(body);
  const { known, unreadCount } = await readRunAnnotations({ github, repo, runs, stateDir });
  if (unreadCount > ANNOTATION_READS_PER_RUN) {
    throw stillReading(`${unreadCount - ANNOTATION_READS_PER_RUN} failed run(s) have no annotations read yet (${ANNOTATION_READS_PER_RUN} are read per run)`);
  }
  return runs.map((run) => ({ ...run, annotations: (known[String(run.id)] ?? []).map((message) => ({ message })) }));
}

function runsOf(body: unknown): RunAnswer[] {
  return asArray(answerOf(body, isRunsAnswer).workflow_runs, "workflow_runs").map((run) => answerOf(run, isRunAnswer));
}

export async function readTrunkRuns({ github, repo, workflow = "trunk.yml" }: TrunkRunsQuery): Promise<RunAnswer[]> {
  const body = await ifTheRepositoryHasIt({ github, repo, workflow }, () => github.api(`repos/${repo}/actions/workflows/${workflow}/runs?branch=main&per_page=${TRUNK_RUNS_WINDOW}`));
  return runsOf(body);
}
