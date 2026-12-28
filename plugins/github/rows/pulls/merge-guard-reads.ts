import type { BranchPull, ClosingIssue, GuardCheckRun, GuardPullRead, OutcomeRead, QueuePull, RecentClosesPull } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { OptionalLabelName, RepositoryArguments, RepositoryRowArguments, RunCarrying } from "../index.types.ts";
import type { RepositoryBranchArguments } from "../misc-rows.types.ts";
import type { PullNumberArguments } from "./gate-pull-reads.types.ts";
import type { BranchComparison, RawCheckRun, RawClosesPull, RawClosingIssue, RawOpenPull, RepositoryCommitArguments, RepositoryHeadArguments } from "./merge-guard-reads.types.ts";

/**
 * The contexts branch protection requires of `main`, or `null` when the answer carries none (an unprotected branch is not "no required checks"). A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function requiredContextsOf({ repo, run }: RepositoryArguments): string[] | null {
  const contexts = JSON.parse(run(["api", `repos/${repo}/branches/main`])).protection?.required_status_checks?.contexts;
  return Array.isArray(contexts) ? contexts : null;
}

/**
 * The check runs of the commit `sha`, all pages. The guard reads these rather than `mergeStateStatus` to tell whether a pull request has actually been tested. A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository, the commit and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.sha the commit's full id
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function checkRunsOfCommit({ repo, sha, run }: RepositoryCommitArguments): GuardCheckRun[] {
  return JSON.parse(run(["api", `repos/${repo}/commits/${sha}/check-runs`, "--paginate"])).check_runs
    .map((checkRun: RawCheckRun) => (
      { id: checkRun.id, name: checkRun.name, status: checkRun.status, conclusion: checkRun.conclusion, completedAt: checkRun.completed_at }));
}

/**
 * When the tip of `main` was committed, as GitHub prints it, or `null` for an empty answer. A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function mainTipDateOf({ repo, run }: RepositoryArguments): string | null {
  return run(["api", `repos/${repo}/commits/main`, "--jq", ".commit.committer.date"]).trim() || null;
}

/**
 * How many commits of `main` the commit `head` does not contain, or `null` when the answer carries no number. A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository, the head commit and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.head the head commit to compare with `main`
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function behindByOf({ repo, head, run }: RepositoryHeadArguments): number | null {
  const value = JSON.parse(run(["api", `repos/${repo}/compare/main...${head}`])).behind_by;
  return typeof value === "number" ? value : null;
}

/**
 * The rows pull request `number` of `repo` would close, as GitHub resolves its closing references, each with its labels. A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository, the pull request and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the pull request's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function closingIssuesOf({ repo, number, run }: RepositoryRowArguments): ClosingIssue[] {
  const [owner, name] = repo.split("/", 2);
  const query = "query($owner:String!,$name:String!,$number:Int!){"
    + "repository(owner:$owner,name:$name){pullRequest(number:$number){"
    + "closingIssuesReferences(first:20){nodes{number title repository{nameWithOwner} labels(first:20){nodes{name}}}}}}}";
  const data = JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `number=${number}`]));
  return data.data.repository.pullRequest.closingIssuesReferences.nodes.map(
    (issue: RawClosingIssue) => ({
      number: issue.number, repo: issue.repository?.nameWithOwner, title: issue.title, labels: issue.labels.nodes.map((label) => label.name),
    }));
}

/** How many of the newest pull requests {@link recentClosesPrsOf} reads. */
const RECENT_CLOSES_PRS = 30;

/**
 * The newest open and merged pull requests of `repo`, each with its body and the rows GitHub resolves it as closing: what a `Closes` mismatch check compares. A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function recentClosesPrsOf({ repo, run }: RepositoryArguments): RecentClosesPull[] {
  const [owner, name] = repo.split("/", 2);
  const query = "query($owner:String!,$name:String!,$count:Int!){"
    + "repository(owner:$owner,name:$name){pullRequests(states:[OPEN,MERGED],first:$count,"
    + "orderBy:{field:CREATED_AT,direction:DESC}){nodes{number body "
    + "closingIssuesReferences(first:20){nodes{number}}}}}}";
  const data = JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `count=${RECENT_CLOSES_PRS}`]));
  return data.data.repository.pullRequests.nodes.map(
    (pull: RawClosesPull) => ({
      number: pull.number, body: pull.body ?? "", resolved: pull.closingIssuesReferences.nodes.map((issue) => issue.number),
    }));
}

/**
 * The names of a pull request's labels as its answer carries them, leaving out a name that is not a string; `null` when the answer carries no list.
 * @param labels the `labels` field of the answer, as it was parsed
 */
const labelNamesOf = (labels: unknown): string[] | null => (Array.isArray(labels)
  ? labels.map((label: OptionalLabelName) => label?.name).filter((name: unknown): name is string => typeof name === "string")
  : null);

/**
 * The names of a pull request's labels when EVERY name is a string, else `null`: a label list that cannot be read whole is no list, because a hold may be among the names left out.
 * @param labels the `labels` field of the answer, as it was parsed
 */
const wholeLabelNamesOf = (labels: unknown): string[] | null => {
  if (!Array.isArray(labels)) return null;
  const names = labels.map((label: OptionalLabelName) => label?.name);
  return names.every((name: unknown) => typeof name === "string") ? (names as string[]) : null;
};

/**
 * Pull request `number` of `repo` as the guard's readiness check reads it: the fields the rules decide on, its labels (`null` when the answer carries no list), its body and its author.
 * The state is GitHub's own word for it (`OPEN`). A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository, the pull request and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the pull request's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function pullForGuard({ repo, number, run }: RepositoryRowArguments): GuardPullRead {
  const pr = JSON.parse(run(["pr", "view", String(number), "--repo", repo, "--json", "number,state,baseRefName,headRefOid,headRefName,labels,body,author"]));
  return { pr: { number: pr.number, state: pr.state, baseRefName: pr.baseRefName, headRefOid: pr.headRefOid, headRefName: pr.headRefName },
    prLabels: labelNamesOf(pr.labels), body: pr.body ?? "", author: pr.author?.login ?? null };
}

/**
 * Pull request `number` of `repo` as the CI gate reads it, from the REST pull (the gate runs against its own commit, where the pull request may be a merge ref): the fields the rules decide on, its
 * labels (`null` when the answer carries no list, or a name that is not a string), its body and its author. The state is the REST word for it (`open`). A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository, the pull request and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the pull request's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function pullForCiGate({ repo, number, run }: RepositoryRowArguments): GuardPullRead {
  const raw = JSON.parse(run(["api", `repos/${repo}/pulls/${number}`]));
  return { pr: { number: raw.number, state: raw.state, baseRefName: raw.base?.ref, headRefOid: raw.head?.sha, headRefName: raw.head?.ref },
    prLabels: wholeLabelNamesOf(raw.labels), body: raw.body ?? "", author: raw.user?.login ?? null };
}

/**
 * Pull request `number` of `repo`'s state, when it merged and when it closed: what a verdict is reconciled against. A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository, the pull request and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.number the pull request's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function pullOutcomeOf({ repo, number, run }: RepositoryRowArguments): OutcomeRead {
  const pr = JSON.parse(run(["pr", "view", String(number), "--repo", repo, "--json", "state,mergedAt,closedAt"]));
  return { state: pr.state, mergedAt: pr.mergedAt ?? null, closedAt: pr.closedAt ?? null };
}

/**
 * The open pull requests whose head branch is `branch`, each with whether auto-merge is requested on it. `reviewDecision` is `null` when the answer carries no such field, and `""` when it is empty. A refused read throws, and core reads that as "could not ask", never "none".
 * @param args the repository, the branch and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.branch the head branch to look for
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function openPullsOfBranch({ repo, branch, run }: RepositoryBranchArguments): BranchPull[] {
  const pulls = JSON.parse(run(["pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--json", "number,autoMergeRequest,headRefOid,reviewDecision"]));
  return pulls.map((pull: RawOpenPull) => (
    { number: pull.number, armed: pull.autoMergeRequest !== null && pull.autoMergeRequest !== undefined, headRefOid: pull.headRefOid, reviewDecision: "reviewDecision" in pull ? (pull.reviewDecision ?? "") : null }));
}

const QUEUE_FIELDS = "number,title,headRefName,mergeable,mergeStateStatus,isDraft,statusCheckRollup";

/**
 * The open pull requests of the repository the working directory belongs to, with what the dispatcher decides readiness on. THROWS when the read is refused or the answer is not JSON.
 * @param args the `run` that reads GitHub
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function openPullsForQueue({ run }: RunCarrying): QueuePull[] {
  return JSON.parse(run(["pr", "list", "--state", "open", "--json", QUEUE_FIELDS]));
}

/**
 * The write: merges pull request `number` (merge commit) and answers what was printed. A refused merge THROWS.
 * @param args the pull request and the `run` that reads GitHub
 * @param args.number the pull request's number
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function mergeQueuedPull({ number, run }: PullNumberArguments): string {
  return run(["pr", "merge", String(number), "--merge"]);
}

/**
 * How far `branch` is ahead of `main`, with the commits it carries: what a merge left behind. THROWS when the read is refused or is not JSON.
 * @param args the repository, the branch and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.branch the branch to compare with `main`
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function compareWithMain({ repo, branch, run }: RepositoryBranchArguments): BranchComparison {
  return JSON.parse(run(["api", `repos/${repo}/compare/main...${branch}`]));
}

/**
 * The write: deletes the branch `branch`. A refused delete THROWS.
 * @param args the repository, the branch and the `run` that reads GitHub
 * @param args.repo the repository as `owner/name`
 * @param args.branch the branch to delete
 * @param args.run runs `gh` with an argument list and returns what it printed
 */
export function deleteBranchOf({ repo, branch, run }: RepositoryBranchArguments): void {

  run(["api", "-X", "DELETE", `repos/${repo}/git/refs/heads/${branch}`]);
}
