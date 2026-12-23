import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows.ts";

/** The fields {@link outsideArmListArgs} reads: every one the verdict decides on except the armed state, which `gh pr list` has no field for. */
const LIST_FIELDS = "number,state,isDraft,baseRefName,isCrossRepository,reviewDecision,labels";

/**
 * The arguments that list `repo`'s open pull requests, at most `limit`, with the fields the outside verdict needs.
 * The call shape lives in the GitHub plugin on purpose: `gh-call-ratchet.test.ts` lets only this plugin gain one, and a baselined file such as `auto-arm-sweep.ts` may not.
 * @param repo the repository, as `owner/name`
 * @param limit the most pull requests to list
 */
export const outsideArmListArgs = (repo: string, limit: number): string[] => ["pr", "list", "--repo", repo, "--state", "open", "--limit", String(limit), "--json", LIST_FIELDS];

/**
 * The write that readies an approved draft, or with `undo` puts it back to a draft. A refused `run` THROWS, and the caller decides what the throw means.
 * @param options the pull request to ready, and how
 * @param options.number the pull request's number
 * @param options.repo the repository, as `owner/name`
 * @param options.run the runner that calls `gh` and throws on a refusal
 * @param options.undo true to put the pull request back to a draft
 */
export function readyPullRequest({ number, repo, run, undo = false }: { number: number; repo: string; run: RowsRun; undo?: boolean }): void {
  run(["pr", "ready", String(number), "--repo", repo, ...(undo ? ["--undo"] : [])]);
}
