import type { CheckAnnotation, ListedRun, MainPullRollup, WorkflowRun } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ApiBudgetReading, CheckRunBrief, OpenPullRow, OriginPull, PullQueueNode } from "../../../../src/plugins/contracts/code-host-rows-queue.types.ts";
import type { RowsHelpersOf, RowsRunners } from "../index.types.ts";
import { GRAPHQL_POOL_PROBE } from "../pool-probes/graphql-pool-probe.ts";
import { withOwnRun } from "../with-own-run.ts";
import type { CheckoutWorkflowRunsArguments, CheckRunAnnotationsArguments, DispatchWorkflowArguments, NamedItem, QueueRows, RepositoryRunArguments, RepositoryShaRunArguments, RestOpenPull, RestOriginPull, RunsBody,TrunkRunsArguments, WorkflowAndCheckRows, WorkflowRunsOnMainArguments } from "./queue-rows.types.ts";

/**
 * The queue field REST cannot carry, for every open pull request in ONE call -- `mergeQueueEntry` is a GraphQL-only object (the armed-state read says the same about its per-PR query), and that query asks about one pull
 * request by number, which would be a call per row. `autoMergeRequest` rides along so a single node answers the whole question of whether a pull request is armed. First 100, matching the REST page of {@link openPullRowsOf}.
 */
export const QUEUE_QUERY = "query($o:String!,$r:String!){repository(owner:$o,name:$r)"
  + "{pullRequests(states:OPEN,first:100){nodes{number autoMergeRequest{enabledAt} "
  + "mergeQueueEntry{state position}}}}}";

/**
 * The operations of this section. They throw when `gh` refuses, and what a caller does with a refusal stays in core: a 404 on the runs read is "no such workflow", an unreadable pool is `null`, and a count that is not a number is not zero.
 * Each takes the caller's `run` where it has one; without one, the code host runs `gh` itself.
 * @param runners the runners of this code host
 * @param runners.own the runner that runs `gh` itself, for an operation that is handed none
 * @param helpers returns the shared helpers, read each time an operation needs them
 */
export function queueRowsOf({ own }: RowsRunners, helpers: RowsHelpersOf): QueueRows {
  return {
    ...workflowAndCheckRowsOf(own),
    originPullOfCommit: withOwnRun(originPullOfCommit, own),
    openPullRowsOf: withOwnRun(openPullRowsOf, own),
    pullQueueStatesOf: withOwnRun(pullQueueStatesOf, own),
    checkRunBriefsOf: withOwnRun(checkRunBriefsOf, own),
    apiBudgetOf: (request) => apiBudgetOf(helpers, request),
  };
}

function workflowAndCheckRowsOf(own: RowsRun): WorkflowAndCheckRows {
  return {
    mainShaOf: withOwnRun(mainShaOf, own),
    checkRunTotalOf: withOwnRun(checkRunTotalOf, own),
    dispatchWorkflow: withOwnRun(dispatchWorkflow, own),
    checkoutWorkflowRunsOf: withOwnRun(checkoutWorkflowRunsOf, own),
    openMainPullRollupsOf: withOwnRun(openMainPullRollupsOf, own),
    workflowRunsOnMain: withOwnRun(workflowRunsOnMain, own),
    trunkRunsOf: withOwnRun(trunkRunsOf, own),
    annotationsOfCheckRun: withOwnRun(annotationsOfCheckRun, own),
  };
}

/**
 * TWO POOLS, BOTH SHARED, AND ONLY THE HEADERS TELL THE TRUTH. `gh api rate_limit` reports zero used, always, for these tokens (measured 2026-09-09: after five real calls it still read `core used 0, remaining 5000` while the same
 * call's headers read `X-Ratelimit-Used: 2109`), so each pool is read off a real call of its own kind: REST for core, GraphQL for graphql. `gh pr list`, `gh issue list` and `gh pr view` spend GRAPHQL and `gh api` spends CORE; a table
 * reading only one pool reports a healthy budget during an outage of the other.
 * @param helpers returns the shared helpers, the pool among them
 * @param request the repository to read and the runner that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.run the executor that runs `gh`
 */
function apiBudgetOf(helpers: RowsHelpersOf, { repo, run }: RepositoryRunArguments): ApiBudgetReading | null {
  const { pool } = helpers();
  const read = (commandArguments: readonly string[]) => pool.fromResponse(pool.rawResponse(commandArguments, run));
  const core = read(["api", `repos/${repo}`, "-i", "--jq", ".name"]);
  const graphql = read(GRAPHQL_POOL_PROBE);
  return core === null && graphql === null ? null : { core, graphql };
}

export function checkRunBriefsOf({ repo, sha, run }: RepositoryShaRunArguments): CheckRunBrief[] {
  const raw = run(["api", `repos/${repo}/commits/${sha}/check-runs`, "--paginate", "--jq", ".check_runs[] | {name, conclusion, completedAt: .completed_at}"]);
  return raw.trim().split("\n").filter(Boolean).flatMap((line) => {
    try { return [JSON.parse(line) as CheckRunBrief]; } catch { return []; }
  });
}

export function pullQueueStatesOf({ repo, run }: RepositoryRunArguments): PullQueueNode[] | null {
  const [owner, name] = repo.split("/", 2);
  const nodes = JSON.parse(run(["api", "graphql", "-f", `query=${QUEUE_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`, "--jq", ".data.repository.pullRequests.nodes"]));
  return Array.isArray(nodes) ? nodes : null;
}

/**
 * Absent draft is kept as `null`, never `false`: absent must stay distinguishable from false.
 * @param request the repository to read and the runner that asks
 * @param request.repo the repository, as `owner/name`
 * @param request.run the executor that runs `gh`
 */
export function openPullRowsOf({ repo, run }: RepositoryRunArguments): OpenPullRow[] | null {
  const pulls: RestOpenPull[] = JSON.parse(run(["api", `repos/${repo}/pulls?state=open&per_page=100`]));
  if (!Array.isArray(pulls)) return null;
  return pulls.map((pull) => openPullRowOf(pull));
}

function openPullRowOf(pull: RestOpenPull): OpenPullRow {
  return {
    number: pull.number,
    headRefName: pull.head?.ref ?? "?",
    headRefOid: pull.head?.sha ?? "",
    updatedAt: pull.updated_at,
    draft: pull.draft ?? null,
    labels: (pull.labels ?? []).map((label) => String(label?.name ?? "")),
    auto_merge: pull.auto_merge ?? null,
  };
}

export function originPullOfCommit({ repo, sha, run }: RepositoryShaRunArguments): OriginPull | null {
  const pulls: RestOriginPull[] = JSON.parse(run(["api", `repos/${repo}/commits/${sha}/pulls`]));
  if (!Array.isArray(pulls) || pulls.length === 0) return null;
  return { number: pulls[0].number, title: String(pulls[0].title ?? ""), labels: (pulls[0].labels ?? []).map((label: NamedItem) => String(label.name)) };
}

export function annotationsOfCheckRun({ repo, checkRunId, run }: CheckRunAnnotationsArguments): CheckAnnotation[] | null {
  const annotations = JSON.parse(run(["api", `repos/${repo}/check-runs/${checkRunId}/annotations`]));
  return Array.isArray(annotations) ? annotations : null;
}

export function trunkRunsOf({ repo, workflow, eventFilter, run }: TrunkRunsArguments): WorkflowRun[] | null {
  const body: RunsBody | null = JSON.parse(run(["api", "--method", "GET", `repos/${repo}/actions/workflows/${workflow}/runs`,
    "-f", "branch=main", ...(eventFilter === null ? [] : ["-f", eventFilter]), "-f", "per_page=10"]));
  if (body === null) throw new Error(`the runs of ${workflow} answered no body`);
  return Array.isArray(body.workflow_runs) ? body.workflow_runs : null;
}

export function workflowRunsOnMain({ repo, workflow, perPage, run }: WorkflowRunsOnMainArguments): WorkflowRun[] {
  return JSON.parse(run(["api", `repos/${repo}/actions/workflows/${workflow}/runs?branch=main&per_page=${perPage}`])).workflow_runs ?? [];
}

export function openMainPullRollupsOf({ repo, run }: RepositoryRunArguments): MainPullRollup[] {
  return JSON.parse(run(["pr", "list", "--repo", repo, "--state", "open", "--base", "main", "--limit", "100",
    "--json", "number,headRefOid,autoMergeRequest,statusCheckRollup,isDraft"]));
}

export function checkoutWorkflowRunsOf({ workflow, limit, run }: CheckoutWorkflowRunsArguments): ListedRun[] | null {
  const runs = JSON.parse(run(["run", "list", `--workflow=${workflow}`, "--limit", String(limit), "--json", "headSha,conclusion,status,databaseId"]));
  return Array.isArray(runs) ? runs : null;
}

export function dispatchWorkflow({ repo, workflow, run }: DispatchWorkflowArguments): void {
  run(["workflow", "run", workflow, "--repo", repo]);
}

export function checkRunTotalOf({ repo, sha, run }: RepositoryShaRunArguments): number {
  return Number(run(["api", `repos/${repo}/commits/${sha}/check-runs`, "--jq", ".total_count"]).trim());
}

export function mainShaOf({ repo, run }: RepositoryRunArguments): string {
  return run(["api", `repos/${repo}/commits/main`, "--jq", ".sha"]).trim();
}
