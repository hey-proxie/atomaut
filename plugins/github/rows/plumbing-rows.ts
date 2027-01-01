import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { AnsweringRun, RunnerRequest } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { CiRunRead, EvalPullRead, EvalRowRead } from "../../../src/plugins/contracts/code-host-rows-plumbing.types.ts";
import { commitsNamingOf, pastPullOf } from "../pulls/past-pull.ts";
import type { RefusedRunFailure, RepositoryArguments, RepositoryRowArguments, RowsHelpersOf, RowsRunners } from "./index.types.ts";
import type { CiRunLogArguments, CompletedRunsBody, OwnRunPicker, PlumbingRows, ReleaseTagArguments } from "./plumbing-rows.types.ts";
import { GRAPHQL_POOL_PROBE } from "./pool-probes/graphql-pool-probe.ts";

/** The words `gh` refuses a log with when the run has none: expired, or never kept. */
const NO_LOG = /log not found/;

/**
 * The plumbing operations of the code host's rows. Each builds the argument list its caller built and reads GitHub's answer as the caller did, and THROWS when `gh` refuses: what a caller does with a refusal stays in core.
 * The caller's `run` is used where it gives one; otherwise the code host runs `gh` itself (`runners.own`).
 * @param runners the runners the code host was built with
 * @param _helpers the code host's read helpers, which these operations do not use
 */
export function plumbingRowsOf(runners: RowsRunners, _helpers: RowsHelpersOf): PlumbingRows {
  const own: OwnRunPicker = (run = runners.own) => run;
  return {
    releasePublishedAtOf: ({ repo, tag, run }) => releasePublishedAtOf({ repo, tag, run: own(run) }),
    gatingCiRunOf: ({ repo, run }) => gatingCiRunOf({ repo, run: own(run) }),
    ciRunLogOf: ({ repo, id, run }) => ciRunLogOf({ repo, id, run: own(run) }),
    restLabelNamesOf: ({ repo, number, run }) => restLabelNamesOf({ repo, number, run: own(run) }),
    graphqlPoolProbeArgs: () => GRAPHQL_POOL_PROBE,
    answeringRunnerWith: (request: RunnerRequest = {}): AnsweringRun => (runners.withAnswer ?? refuseRunnerWithPolicy)(request),
    ...evalRows(own),
  };
}

function refuseRunnerWithPolicy(): never {
  throw new Error("this code host's rows were built with no runner of their own, so a runner with a policy cannot be made");
}

/** The reads of both evals, the reviewer's and the ticket eval's capture, each run with the runner `own` picks. */
function evalRows(own: OwnRunPicker): Pick<PlumbingRows, "pullForReviewEvalOf" | "rowForReviewEvalOf" | "pastPullOf" | "commitsNamingOf"> {
  return { ...reviewEvalRows(own), ...captureRows(own) };
}

function reviewEvalRows(own: OwnRunPicker): Pick<PlumbingRows, "pullForReviewEvalOf" | "rowForReviewEvalOf"> {
  return {
    pullForReviewEvalOf: ({ repo, number, run }) => pullForReviewEvalOf({ repo, number, run: own(run) }),
    rowForReviewEvalOf: ({ repo, number, run }) => rowForReviewEvalOf({ repo, number, run: own(run) }),
  };
}

function captureRows(own: OwnRunPicker): Pick<PlumbingRows, "pastPullOf" | "commitsNamingOf"> {
  return {
    pastPullOf: ({ repo, number, run }) => pastPullOf({ repo, number, run: own(run) }),
    commitsNamingOf: ({ repo, text, run }) => commitsNamingOf({ repo, text, run: own(run) }),
  };
}

export function rowForReviewEvalOf({ repo, number, run }: RepositoryRowArguments): EvalRowRead {
  return JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "title,body"]));
}

export function pullForReviewEvalOf({ repo, number, run }: RepositoryRowArguments): EvalPullRead {
  return JSON.parse(run(["pr", "view", String(number), "--repo", repo, "--json", "title,body,baseRefOid,headRefOid"]));
}

/**
 * The names of the labels of row `number` of `repo`, over REST.
 * @param read the row to read, and the runner that makes the read
 * @param read.repo the tracker the row lives in
 * @param read.number the row's number
 * @param read.run the runner the command goes through
 */
export function restLabelNamesOf({ repo, number, run }: RepositoryRowArguments): string[] {
  return JSON.parse(run(["api", `repos/${repo}/issues/${number}`, "--jq", "[.labels[].name]"]));
}

/**
 * A run's whole log, or `""` when `gh` says it has none (an answer about the run); any other refusal is rethrown.
 * @param read the run to read, and the runner that makes the read
 * @param read.repo the tracker the run belongs to
 * @param read.id the run's id
 * @param read.run the runner the command goes through
 */
export function ciRunLogOf({ repo, id, run }: CiRunLogArguments): string {
  try {
    return run(["run", "view", String(id), "--repo", repo, "--log"]);
  } catch (error) {
    if (NO_LOG.test(`${(error as RefusedRunFailure | null)?.stderr ?? ""}${(error as RefusedRunFailure | null)?.message ?? ""}`)) return "";
    throw error;
  }
}

/**
 * The newest completed `ci.yml` run that gates `main`: the merge queue's first, else `main`'s own; `null` when neither question returns one.
 * @param read the repository to ask, and the runner that makes the read
 * @param read.repo the repository the run belongs to
 * @param read.run the runner the command goes through
 */
export function gatingCiRunOf({ repo, run }: RepositoryArguments): CiRunRead | null {
  const found = newestCompletedRun(repo, "event=merge_group", run) ?? newestCompletedRun(repo, "branch=main", run);
  return found === undefined || found === null ? null : { id: found.id, sha: found.head_sha, createdAt: found.created_at, event: found.event };
}

/**
 * The newest completed `ci.yml` run of `repo` that satisfies `filter` (a query-string fragment), or `undefined` when the answer lists none.
 * @param repository the repository whose runs are asked for
 * @param filter the query-string fragment the runs must satisfy
 * @param run the runner the command goes through
 */
function newestCompletedRun(repository: string, filter: string, run: RowsRun): NonNullable<CompletedRunsBody["workflow_runs"]>[number] | undefined {
  const answer: CompletedRunsBody = JSON.parse(run(["api", `repos/${repository}/actions/workflows/ci.yml/runs?${filter}&status=completed&per_page=1`]));
  return answer.workflow_runs?.[0];
}

/**
 * When `tag` of `repo` was published as a release (epoch ms), or `null` when the release carries no date that parses.
 * @param read the release to read, and the runner that makes the read
 * @param read.repo the repository the release belongs to
 * @param read.tag the release's tag
 * @param read.run the runner the command goes through
 */
export function releasePublishedAtOf({ repo, tag, run }: ReleaseTagArguments): number | null {
  const published = Date.parse(JSON.parse(run(["api", `repos/${repo}/releases/tags/${tag}`])).published_at);
  return Number.isNaN(published) ? null : published;
}
