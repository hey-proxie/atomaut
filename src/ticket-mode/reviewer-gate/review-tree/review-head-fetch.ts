// @ts-check
import { gitReason, isBranchName, REVIEW_GIT } from "../reviewer-start-steps.ts";
import type { ExpectedHead, Fetch, ReviewHeadRequest } from "./review-head-fetch.types.ts";

/**
 * Fetches the head of pull request `pr` into `ref` through `run`, from `refs/pull/<pr>/head`, or from `expected`'s branch when that fails. Answers null once `ref` holds it, else why the branch could not stand in, for the checkout's
 * refusal. With no `expected`, or a branch name git would not take, the pull reference's failure is thrown as it is.
 */
export async function fetchReviewHead({ run, ref, pr, expected }: Fetch & ReviewHeadRequest): Promise<string | null> {
  try {
    await run(REVIEW_GIT.fetch(pr, ref));
    return null;
  } catch (error) {
    if (expected === undefined || !isBranchName(expected.branch)) throw error;
    return await whyBranchCannotStandIn({ run, ref }, expected, gitReason(error));
  }
}

/** {@link fetchReviewHead}'s second try: `fetch` of `expected`'s branch, after the pull reference's fetch failed with `pullFailure`. Null when the branch is at the expected head. */
async function whyBranchCannotStandIn(fetch: Fetch, expected: ExpectedHead, pullFailure: string): Promise<string | null> {
  try {
    const at = await fetchedFromBranch(fetch, expected.branch);
    return at === expected.head ? null : `${pullFailure}; and its branch \`${expected.branch}\` is at ${at.slice(0, 8)}, not the reported head ${expected.head.slice(0, 8)}`;
  } catch (error) {
    return `${pullFailure}; and from its branch \`${expected.branch}\`: ${gitReason(error)}`;
  }
}

/** Fetches `branch` into `ref` through `run`, and answers the commit fetched. */
async function fetchedFromBranch({ run, ref }: Fetch, branch: string): Promise<string> {
  await run(REVIEW_GIT.fetchBranch(branch, ref));
  const output = await run(REVIEW_GIT.head(ref));
  return output.trim();
}
