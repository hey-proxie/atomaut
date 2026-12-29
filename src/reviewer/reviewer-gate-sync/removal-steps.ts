/** The steps that remove a review tree and its private refs, each removal logged. */
import { firstLine } from "../../agents/herdr-agents.ts";
import { reviewRefsOf } from "../../ticket-mode/reviewer-gate/review-checkout.ts";
import { removalLine, REVIEW_GIT } from "../../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import type { LoggedRemoval, RemoveFacts, TreeRemoval } from "./removal-steps.types.ts";

export function removeTreeAndRefs({ path, session, pr, key, git, exists, repoRoot, record }: RemoveFacts): string | null {
  if (exists(path)) removeLoggedCheckout({ path, session, git, repoRoot, record });
  if (exists(path)) return `${path} is still there after \`git worktree remove\``;
  for (const ref of reviewRefsOf(pr, key)) git("git", ["-C", repoRoot, ...REVIEW_GIT.dropRef(ref)]);
  return null;
}

/**
 * #2827: {@link removeReviewCheckout}'s one `git worktree remove`, WITH its line -- `removing` BEFORE the delete, `removed` or
 * `failed` after, in the log #2782 introduced -- so a later session can read who removed a tree. A line that cannot be
 * written is a removal that does not happen (it throws, and the caller reports it): a delete nobody can see is the defect.
 *
 * NO `claimRefusal`, on purpose: a review checkout lives under {@link REVIEW_CHECKOUT_ROOT} and is named for a `reviewer-<n>`
 * instance, which no row claims, so it is never a claimed row's tree and the row's `session:` label has nothing to say here.
 * @param options the tree being removed, and the git and log it is removed with
 * @param options.path the tree being removed
 * @param options.session the reviewer instance whose tree it is
 * @param options.git runs the git command, and throws when it fails
 * @param options.repoRoot the repository the tree is a worktree of
 * @param options.record writes a line to the removal log
 */
function removeLoggedCheckout({ path, session, git, repoRoot, record }: LoggedRemoval) {
  const line = removalLine(path, session);
  record({ ...line, event: "removing" });
  removeTreeOrRecord({ path, repoRoot, git, record, line });
  record({ ...line, event: "removed" });
}

function removeTreeOrRecord({ path, repoRoot, git, record, line }: TreeRemoval) {
  try {
    git("git", ["-C", repoRoot, ...REVIEW_GIT.remove(path)]);
  } catch (error) {
    record({ ...line, event: "failed", detail: firstLine(error) });
    throw error;
  }
}
