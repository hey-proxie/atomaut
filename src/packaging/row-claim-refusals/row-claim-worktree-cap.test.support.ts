/** The fixtures the tests of `row-claim-worktree-cap.test.ts` share with the tests moved out of it. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import type { ClaimTreeDependencies } from "../../row-claim.types.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";
import type { WorktreeListing,WorktreeScenario } from "./row-claim-worktree-cap.types.ts";

export const ROW = 1036;

export const SESSION = "worker-agent-org-1036";

export const BRANCH = "agent/the-claim-time-cap-agent-org-1036";

export const memory = memoryClaimGit();

/**
 * Claims row 1036 in the scratch checkout, which holds the live worktrees the options give.
 * @param fx the scratch repository from `repository()`
 * @param given the claim's options
 * @param given.count how many live worktrees the checkout holds, 0 when not given
 * @param given.order the list that records each call that would write
 * @param given.listing the text `git worktree list` answers with, instead of a count
 */
export function claimIn(fx: ReturnType<typeof repository>, { count = 0, order = [], listing }: WorktreeScenario) {
  const claim = ((_n: number, _s: string, dependencies: ClaimTreeDependencies) => {
    order.push("claim");
    return { claimed: true, statusMoved: true, seen: dependencies.worktree };
  }) as never;
  return claimWithWorktree(ROW, SESSION, {
    branch: BRANCH, worktree: fx.tree, clone: fx.checkout, claim,
    run: runWithListing(listing ?? (() => listingOf(count))),
    exists: () => false, stamp: () => {}, exec: () => "",
  });
}

/**
 * The `git` of the scratch checkout, except that `git worktree list` answers `listing()` with a fixture count, not N real trees.
 * @param listing returns the text `git worktree list` answers with
 */
export function runWithListing(listing: WorktreeListing) {
  return (command: string, arguments_: string[]): string => {
    if (command === "git" && arguments_.includes("worktree") && arguments_.includes("list")) return listing();
    return memory.run(process.cwd())(command, arguments_);
  };
}

/** `git worktree list --porcelain` for `count` worktrees: one `worktree` entry each, the blank line between entries as git prints it. */
export function listingOf(count: number): string {
  return Array.from({ length: count }, (_, i) => `worktree /scratch/wt-${i}\nHEAD ${"0".repeat(40)}\nbranch refs/heads/agent/x-${i}\n`).join("\n");
}

/** A checkout with a bare origin holding `main`. */
export function repository() {
  const directory = mkdtempSync(resolve(tmpdir(), "row-claim-cap-"));
  const checkout = resolve(directory, "checkout");
  memory.clone(checkout, { "package.json": "{\"name\":\"probe\",\"version\":\"0.0.0\"}\n" });
  return { dir: directory, checkout, tree: resolve(directory, "wt-1036") };
}

export function inScratchRepository(check: (fx: ReturnType<typeof repository>) => void): void {
  const fx = repository();
  try {
    check(fx);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
}
