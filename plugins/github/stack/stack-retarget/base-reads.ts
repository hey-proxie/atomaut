import type { HeadPull, PullBaseAndState, PullHeadRow } from "./base-reads.types.ts";
import type { Step } from "./steps.types.ts";

/**
 * The repository's default branch, which a stacked pull request is retargeted to. Throws when GitHub does not name one.
 * @param repository the repository as `owner/name`
 */
export function* defaultBranchOf(repository: string): Step<string> {
  const branch = (yield ["repo", "view", repository, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]).trim();
  if (branch === "") throw new Error(`${repository} names no default branch`);
  return branch;
}

/**
 * The pull requests in `repository` whose head is `branch`, all of them, with the commit each head was at.
 * @param repository the repository as `owner/name`
 * @param branch the head branch to look for
 */
export function* headPulls(repository: string, branch: string): Step<HeadPull[]> {
  const pulls: PullHeadRow[] = JSON.parse(yield ["pr", "list", "--repo", repository, "--head", branch, "--state", "all", "--json", "state,headRefOid"]);
  return pulls.map(({ state, headRefOid }) => ({ state, oid: headRefOid }));
}

/**
 * The commit `branch` is at in `repository`: undefined on GitHub's 404 (the branch is deleted), and an error for any other answer, so the pull request is asked again.
 * @param repository the repository as `owner/name`
 * @param branch the branch to look up
 */
export function* branchHeadOf(repository: string, branch: string): Step<string | undefined> {
  try {
    return (yield ["api", `repos/${repository}/branches/${encodeURIComponent(branch)}`, "--jq", ".commit.sha"]).trim();
  } catch (error) {
    if (/HTTP 404/.test(String((error as Error)?.message ?? error))) return undefined;
    throw error;
  }
}

/**
 * Whether `commit` is on `defaultBranch` in `repository`: GitHub's comparison says `behind` or `identical`. Any other status is not "on it"; a failed call throws, so the pull request is asked again on the next sweep.
 * @param repository the repository as `owner/name`
 * @param defaultBranch the repository's default branch
 * @param commit the commit to look for on the default branch
 */
export function* onDefaultBranch(repository: string, defaultBranch: string, commit: string): Step<boolean> {
  const status = (yield ["api", `repos/${repository}/compare/${defaultBranch.split("/").map(encodeURIComponent).join("/")}...${commit}`, "--jq", ".status"]).trim();
  return status === "behind" || status === "identical";
}

/**
 * The pull request's base and state as GitHub gives them. Throws when GitHub does not name a base.
 * @param url the pull request's address
 */
export function* readPull(url: string): Step<PullBaseAndState> {
  const answer = JSON.parse(yield ["pr", "view", url, "--json", "baseRefName,state"]);
  if (typeof answer?.baseRefName !== "string") throw new TypeError("its base could not be read");
  return { base: answer.baseRefName, state: String(answer.state) };
}
