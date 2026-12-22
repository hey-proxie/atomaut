// @ts-check
import { gitReason, isBranchName, REVIEW_GIT } from "./reviewer-start-steps.ts";

/**
 * GITHUB SOMETIMES NEVER MAKES `refs/pull/<n>/head` (a11ign/control#207, 2026-12-22, HEY-262), and a checkout that knows only that reference then never starts. The head is then fetched from the pull request's branch into the same private ref,
 * and is used only when it IS the head the code host reported: a branch that has moved on has another head, which gets its own review. The branch is fetched by name and not the commit by its sha, which would still succeed after the branch
 * moved. A fork is refused before any checkout is made (`review-trust.ts`), so `origin` is the only remote asked.
 */

/** The head the code host reported for a pull request, and the branch it is on. */
export type ExpectedHead = Readonly<{ head: string; branch: string }>;

/** Runs one git call in the clone, given what follows `-C <clone>`. */
type InClone = (args: string[]) => Promise<string>;

/** What a fetch of a head works with: `run`, the clone's git, and the private `ref` the head is fetched into. */
type Fetch = Readonly<{ run: InClone; ref: string }>;

/**
 * Fetches the head of pull request `pr` into `ref` through `run`, from `refs/pull/<pr>/head`, or from `expected`'s branch when that fails. Answers null once `ref` holds it, else why the branch could not stand in, for the checkout's
 * refusal. With no `expected`, or a branch name git would not take, the pull reference's failure is thrown as it is.
 */
export async function fetchReviewHead({ run, ref, pr, expected }: Fetch & Readonly<{ pr: number; expected?: ExpectedHead }>): Promise<string | null> {
  try {
    await run(REVIEW_GIT.fetch(pr, ref));
    return null;
  } catch (err) {
    if (expected === undefined || !isBranchName(expected.branch)) throw err;
    return await whyBranchCannotStandIn({ run, ref }, expected, gitReason(err));
  }
}

/** {@link fetchReviewHead}'s second try: `fetch` of `expected`'s branch, after the pull reference's fetch failed with `pullFailure`. Null when the branch is at the expected head. */
async function whyBranchCannotStandIn(fetch: Fetch, expected: ExpectedHead, pullFailure: string): Promise<string | null> {
  try {
    const at = await fetchedFromBranch(fetch, expected.branch);
    return at === expected.head ? null : `${pullFailure}; and its branch \`${expected.branch}\` is at ${at.slice(0, 8)}, not the reported head ${expected.head.slice(0, 8)}`;
  } catch (err) {
    return `${pullFailure}; and from its branch \`${expected.branch}\`: ${gitReason(err)}`;
  }
}

/** Fetches `branch` into `ref` through `run`, and answers the commit fetched. */
async function fetchedFromBranch({ run, ref }: Fetch, branch: string): Promise<string> {
  await run(REVIEW_GIT.fetchBranch(branch, ref));
  return (await run(REVIEW_GIT.head(ref))).trim();
}
