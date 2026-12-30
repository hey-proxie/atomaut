/** The release the tool's checkout may move to: the checkout must be a clean primary clone, and the tag must be one its remote holds. */

import { isPrimaryWorktree } from "../lib/git/primary-worktree.ts";
import { chooseReleaseTag, isReleaseTag, LATEST } from "../lib/versions/release-tag.ts";
import type { GitRunner } from "../update-primary.types.ts";

/** @param run @returns {string[]} */
export const tagNames = (run: GitRunner): string[] => run(["tag", "--list"]).split("\n").filter((name) => name !== "");

export function releaseToMove(root: string, run: GitRunner, toolVersion: string): string {
  assertPrimaryCheckout(root);
  assertCleanCheckout(root, run);
  run(["fetch", "--force", "--tags", "--quiet", "origin"]);
  const tags = tagNames(run);
  const tag = chooseReleaseTag(tags, toolVersion);
  if (tag === null) throw noTagRefusal(root, toolVersion, tags);
  return tag;
}

function assertPrimaryCheckout(root: string): void {
  if (!isPrimaryWorktree(root)) {
    throw new Error(`${root} is not a primary checkout (its .git is a linked worktree's, not a real directory) -- the tool's `
      + "checkout is a plain clone, and detaching a linked worktree would take it off the branch it is for.");
  }
}

function assertCleanCheckout(root: string, run: GitRunner): void {
  const dirty = dirtyPaths(run);
  if (dirty.length > 0) {
    throw new Error(`${root} has uncommitted changes to tracked files, so it was NOT moved:\n${dirty.join("\n")}\nThe tool's `
      + "checkout is read-only except fast-forward; commit the change where the tool is developed and discard it here.");
  }
}

/**
 * WHY NO TAG WAS CHOSEN, naming the pin or the missing release, and saying that nothing moved and that `origin/main` was not used instead.
 * @param root the tool's checkout
 * @param toolVersion `"latest"`, or the release tag the host is held at
 * @param tags the tags the checkout holds
 */
function noTagRefusal(root: string, toolVersion: string, tags: string[]) {
  const why = toolVersion === LATEST
    ? `it holds no release tag (v<major>.<minor>.<patch>) after fetching them; the tags it has: ${tags.join(", ") || "none"}`
    : `\`toolVersion\` pins ${toolVersion} and no such release tag exists after fetching them; the release tags it has: ${tags.filter(isReleaseTag).join(", ") || "none"}`;
  return new Error(`${root} was NOT moved: ${why}. It stays where it is and does NOT fall back to origin/main: the host runs a release, or the last one it ran.`);
}

/**
 * The tracked files a checkout has modified, staged or not: what makes it dirty. A list, so a refusal can name them.
 * @param run @returns {string[]}
 */
function dirtyPaths(run: GitRunner): string[] {
  return run(["status", "--porcelain", "--untracked-files=no"]).split("\n").filter((line) => line !== "");
}
