// @ts-check
/** The pull request's own diff, worked out against its freshly fetched base (A11-375). */

import type { ReviewDiff } from "../review-diff.types.ts";
import { reviewTreeLocation } from "../review-tree/review-checkout.ts";
import { baseNameRefusal, changedPathsOf,REVIEW_GIT, reviewDiffRefusal } from "../reviewer-start-steps.ts";
import type { DiffAgainstBase,ReviewDiffAnswer, ReviewDiffRequest } from "./diff.types.ts";
import { defaultGitAsync } from "./real-programs.ts";

/**
 * THE PULL REQUEST'S OWN DIFF, worked out by the tick (A11-375): pull request `pr`'s `base` is fetched by name into its private base ref, and `head` is diffed against its merge base with that, which is the
 * file list the code host shows for the pull request. The reviewer is told this list and does not work it out: its sandbox cannot fetch, so its `origin/<base>` is whatever the clone last fetched, and against
 * a stale one a branch that merged a newer `main` (agent-org#1970), or branched from one (a11ign#5755), carries every other ticket's files `main` gained since.
 * NO FALLBACK: no base name, a fetch that fails or no merge base is a refusal, and never a diff against the clone's `origin/<base>`. It runs through `git` in the repository `session`'s checkout is made in,
 * or in `given` when a caller names one.
 */
export async function reviewDiffAsync({ pr, session, base, head, git = defaultGitAsync, repoRoot: given }: ReviewDiffRequest): Promise<ReviewDiffAnswer> {
  const where = baseNameRefusal(pr, base) ?? reviewTreeLocation(session, given);
  if ("refusal" in where) return where;
  return diffOrRefusal({ git, repoRoot: where.repoRoot, ref: where.baseRef(pr), base, head }, pr);
}

/** {@link diffAgainstFetchedBase} for `where`, or the refusal for pull request `pr` naming why a git call of it threw. */
async function diffOrRefusal(where: Parameters<typeof diffAgainstFetchedBase>[0], pr: number): Promise<ReviewDiffAnswer> {
  try {
    return await diffAgainstFetchedBase(where);
  } catch (error) {
    return reviewDiffRefusal(pr, where.base, error);
  }
}

/** Fetches `base` into `ref` in `repoRoot`, then answers what `head` changes since its merge base with that: every call through `git`, which rejects when one fails. */
async function diffAgainstFetchedBase({ git, repoRoot, ref, base, head }: DiffAgainstBase): Promise<ReviewDiff> {
  await git("git", ["-C", repoRoot, ...REVIEW_GIT.fetchBranch(base, ref)]);
  const baseTipOutput = await git("git", ["-C", repoRoot, ...REVIEW_GIT.head(ref)]);
  const baseTip = baseTipOutput.trim();
  const mergeBaseOutput = await git("git", ["-C", repoRoot, ...REVIEW_GIT.mergeBase(ref, head)]);
  const mergeBase = mergeBaseOutput.trim();
  return { base, baseTip, mergeBase, head, files: changedPathsOf(await git("git", ["-C", repoRoot, ...REVIEW_GIT.changedPaths(mergeBase, head)])) };
}
