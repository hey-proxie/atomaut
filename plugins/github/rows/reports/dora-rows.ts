/** Each read takes the `run` the reader hands it, which carries the read budget and the bound on a call, and THROWS when the read is refused or is not JSON. */
import type { ComparisonPage, ReleaseRecord } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RepositoryArguments, RepositoryRowArguments } from "../index.types.ts";
import { presentedRows } from "../present-row.ts";
import type { PullMergeFacts, RepositoryComparisonArguments, RepositoryRefArguments } from "./dora-rows.types.ts";

/**
 * The commit a tag or sha names, as `<sha> <parent shas, comma-joined>`: one read that carries the parents too.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.ref the tag or sha to read
 * @param input.run the runner that asks gh for the answer
 */
export function commitAndParentsTextOf({ repo, ref, run }: RepositoryRefArguments): string {
  return run(["api", `repos/${repo}/commits/${encodeURIComponent(ref)}`, "--jq", `[.sha, (.parents | map(.sha) | join(","))] | join(" ")`]);
}

/**
 * Every release of `repo`, drafts included, flattened out of the pages.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.run the runner that asks gh for the answer
 */
export function releasesOf({ repo, run }: RepositoryArguments): ReleaseRecord[] {
  return presentedRows<ReleaseRecord>(JSON.parse(run(["api", `repos/${repo}/releases`, "--paginate", "--slurp"])).flat());
}

/**
 * Whether `repo` has issues enabled: a repository that only holds code has none and can have none.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.run the runner that asks gh for the answer
 */
export function hasIssuesEnabled({ repo, run }: RepositoryArguments): boolean {
  return JSON.parse(run(["repo", "view", repo, "--json", "hasIssuesEnabled"])).hasIssuesEnabled === true;
}

/**
 * The pages of the comparison `base...head`: the status once, and the commits of `head` that `base` lacks.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.base the branch or tag the comparison starts from
 * @param input.head the branch or tag the comparison ends at
 * @param input.run the runner that asks gh for the answer
 */
export function compareRangeOf({ repo, base, head, run }: RepositoryComparisonArguments): ComparisonPage[] {
  return JSON.parse(run(["api", `repos/${repo}/compare/${base}...${head}?per_page=100`, "--paginate", "--slurp"]));
}

/**
 * The merge commit of pull request `number` of `repo` and when it merged.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the pull request's number
 * @param input.run the runner that asks gh for the answer
 */
export function pullMergeOf({ repo, number, run }: RepositoryRowArguments): PullMergeFacts {

  return JSON.parse(run(["pr", "view", String(number), "-R", repo, "--json", "mergeCommit,mergedAt"]));
}

/** The operations of this group. */
export const doraRows = { commitAndParentsTextOf, releasesOf, hasIssuesEnabled, compareRangeOf, pullMergeOf };
