import type { OpenPullNode, RowsRun, SweepFacts } from "../../../src/plugins/contracts/code-host-rows.ts";
import { armedNodeOf, armedFromApi } from "./pulls/armed-state.ts";
import { outsideArmListArgs } from "./outside-arm-calls.ts";
import { pullRequestFieldsOf } from "./pulls/pull-request-fields.ts";

const CANDIDATES_QUERY = "query($o:String!,$r:String!,$b:String!,$limit:Int!){repository(owner:$o,name:$r)"
  + "{pullRequests(states:OPEN,baseRefName:$b,first:$limit)"
  + "{nodes{number isDraft merged autoMergeRequest{enabledAt} mergeQueueEntry{state}}}}}";

/** The branch the sweep arms against, and how many open pull requests it reads. */
const CANDIDATE_BASE = "main";
const CANDIDATE_LIMIT = 100;

/**
 * The open pull requests of `repo` against `main` as nodes of the armed rule's fields. THROWS when the read is refused or the answer is not JSON.
 * @param options the repository to read, and the runner for it
 * @param options.repo the repository, as `owner/name`
 * @param options.run the runner that calls `gh` and throws on a refusal
 */
export function readOpenPullNodes({ repo, run }: { repo: string; run: RowsRun }): OpenPullNode[] {
  return JSON.parse(run(openPullRequestsQueryArguments(repo)));
}

/** The `gh` arguments that list `repo`'s open pull requests against `main` with what the armed rule reads, jq'd down to the nodes. */
export function openPullRequestsQueryArguments(repo: string): string[] {
  const [owner, name] = String(repo).split("/");
  return ["api", "graphql", "-f", `query=${CANDIDATES_QUERY}`,
    "-f", `o=${owner}`, "-f", `r=${name}`, "-f", `b=${CANDIDATE_BASE}`, "-F", `limit=${CANDIDATE_LIMIT}`,
    "--jq", ".data.repository.pullRequests.nodes"];
}

/**
 * Did pull request `number` merge? THROWS when the read is refused.
 * @param options the pull request to read
 * @param options.repo the repository, as `owner/name`
 * @param options.number the pull request's number, as text
 * @param options.run the runner that calls `gh` and throws on a refusal
 */
export function isMergedPull({ repo, number, run }: { repo: string; number: string; run: RowsRun }): boolean {
  return JSON.parse(run(["api", `repos/${repo}/pulls/${number}`, "--jq", "{merged: .merged}"]))?.merged === true;
}

/**
 * Is pull request `number` armed (auto-merging, queued or merged)? THROWS when the read is refused.
 * @param options the pull request to read
 * @param options.repo the repository, as `owner/name`
 * @param options.number the pull request's number, as text
 * @param options.run the runner that calls `gh` and throws on a refusal
 */
export function isArmedPull({ repo, number, run }: { repo: string; number: string; run: RowsRun }): boolean {
  return armedFromApi(armedNodeOf({ number, repo, run }));
}

/**
 * What the sweep reads of one candidate: five reads in a row, so a candidate that vanishes between them is one failure. THROWS when any is refused.
 * @param options the candidate pull request to read
 * @param options.repo the repository, as `owner/name`
 * @param options.number the pull request's number, as text
 * @param options.run the runner that calls `gh` and throws on a refusal
 */
export function readSweepFacts({ repo, number, run }: { repo: string; number: string; run: RowsRun }): SweepFacts {
  const view = (field: string, jq: string): string => run(["pr", "view", number, "--repo", repo, "--json", field, "-q", jq]).trim();
  const labels = JSON.parse(view("labels", "[.labels[].name]"));
  const author = view("author", ".author.login");
  const prBody = view("body", ".body");
  const head = view("headRefOid", ".headRefOid");
  const checkRunCount = Number(run(["api", `repos/${repo}/commits/${head}/check-runs`, "--jq", ".total_count"]).trim());
  return { labels, author, prBody, head, checkRunCount };
}

/**
 * Is the head of pull request `number` in a fork? `null` when it could not be read: absence is not proof, and a caller treats it as a fork.
 * @param options the pull request to read
 * @param options.repo the repository, as `owner/name`
 * @param options.number the pull request's number, as text
 * @param options.run the runner that calls `gh` and throws on a refusal
 */
export function isCrossRepositoryPull({ repo, number, run }: { repo: string; number: string; run: RowsRun }): boolean | null {
  const read = pullRequestFieldsOf({ repo, number: Number(number), fields: "isCrossRepository", run })?.isCrossRepository;
  return typeof read === "boolean" ? read : null;
}

/** The open pull requests of `repo` with the fields the outside home of arming decides on (`gh pr list` has no field for the armed state, which {@link readOpenPullNodes} reads). THROWS when the read is refused or is not JSON.
 * @param options the repository to list, and how many
 * @param options.repo the repository, as `owner/name`
 * @param options.limit the most pull requests to list
 * @param options.run the runner that calls `gh` and throws on a refusal
 */
export function readOutsideArmListed({ repo, limit, run }: { repo: string; limit: number; run: RowsRun }): unknown {
  return JSON.parse(run(outsideArmListArgs(repo, limit)));
}
