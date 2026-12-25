/**
 * The open pull requests that hold a tree: the listing of them, read once per run, and the reason an open PR names a tree's branch or its session.
 */
import { REPO } from "../project/project-identity.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { readOpenPullHeads } from "../ticket-port/open-pull-heads.ts";
import { worktreeOwner } from "../worktree/worktree-owner.ts";
import { defaultGh } from "../worktree/worktree-removal.ts";
import type { WorktreeEntry } from "../lib/worktree-git.types.ts";
import { PULL_LIST_LIMIT } from "./prune-limits.ts";
import type { OpenPullHead } from "../ticket-port/open-pull-heads.ts";
import type { ListOpenPullsOptions } from "./open-pr-holds.types.ts";
import type { OpenPulls } from "./index.types.ts";
import type { Gh } from "../worktree/worktree-removal.types.ts";

/**
 * Every open PR of the repo, or the reason they could not be read. The read is `readOpenPullHeads` (ticket-port); the runner is
 * `defaultGh`, whose spawn lives in worktree-removal.ts with the other removal reads.
 * @param [deps]
 * @param deps.gh the Gh
 */
export function listOpenPulls({ gh = defaultGh }: ListOpenPullsOptions = {}): OpenPulls {
  return readOpenPullHeads(REPO, gh, PULL_LIST_LIMIT);
}

/**
 * #1167: why an OPEN PR holds this tree, or null when none does. A PR holds it when the PR's head branch is the tree's branch,
 * or when the PR carries the tree's session label (the name in its `.a11y-owner` stamp). A listing that could not be read holds
 * EVERY tree: the prune cannot say that no PR is open, so it removes nothing.
 * @param entry the tree whose branch and owner label are checked
 * @param listing the open pull requests, or the reason they could not be read
 */
export function openPrHold(entry: WorktreeEntry, listing: OpenPulls): string | null {
  if (!listing.read) return `${entry.path} is kept: the open pull requests could not be listed (${listing.reason}), so no PR can be ruled out`;
  const owner = worktreeOwner(entry.path);
  const label = owner === null ? null : `${SESSION_PREFIX}${owner}`;
  for (const pull of listing.pulls) {
    const hold = pullHoldOf(entry, label, pull);
    if (hold !== null) return hold;
  }
  return null;
}

function pullHoldOf(entry: WorktreeEntry, label: string | null, pull: OpenPullHead): string | null {
  const isOnBranch = entry.branch !== null && pull.headRefName === entry.branch;
  const onLabel = label !== null && pull.labels.includes(label);
  if (isOnBranch) return `${entry.path} is kept: open pull request #${pull.number} (${pull.url}) has head branch ${entry.branch}`;
  if (onLabel) return `${entry.path} is kept: open pull request #${pull.number} (${pull.url}) carries ${label}`;
  return null;
}
