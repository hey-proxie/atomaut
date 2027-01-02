// @ts-check
/** What a reviewer left changed in its tree, thrown away before the next start puts the tree at a head (HEY-706). */

import { lstat } from "node:fs/promises";
import { join } from "node:path";

import type { DiscardRequest, InTree } from "./discard.types.ts";

/** The most lines of a discarded diff the journal is given. */
const JOURNALED_LINES = 20;

/** The untracked files that stay: what a verdict or a blocked note is written as, and linked packages. */
const KEPT = ["node_modules", "*.md", "*.markdown", "*.txt", "*.json"].flatMap((pattern) => ["-e", pattern]);

/**
 * Whether `path` is the top of a linked worktree, whose `.git` is a file. A clone's is a folder, and a folder with none would have git act on a repository above it.
 *
 * @param path the folder asked about
 */
export async function isLinkedWorktree(path: string): Promise<boolean> {
  try {
    const entry = await lstat(join(path, ".git"));
    return entry.isFile();
  } catch {
    return false;
  }
}

/**
 * Puts a review tree at `head` with what changed in it thrown away, and journals what was. A review tree is the board's own and holds nobody's work; anything that is not a linked worktree is left alone.
 *
 * @param request the tree, the head it is to be at, git, and the journal
 * @param request.path the review tree
 * @param request.head the commit the tree is to be at
 * @param request.git runs git and answers its output
 * @param request.journal writes a line to the board's journal
 * @param request.isLinkedTree tells whether a folder is a linked worktree
 */
export async function discardReviewerChanges({ path, head, git, journal, isLinkedTree }: DiscardRequest): Promise<void> {
  if (!await isLinkedTree(path)) return;
  const inTree: InTree = async (...arguments_) => git("git", ["-C", path, ...arguments_]);
  const left = await leftBy(inTree);
  if (left === "") return;
  journal(`discarding what was changed in the review tree ${path}:\n${cut(left)}`);
  await inTree("checkout", "--quiet", "--force", "--detach", head);
  await inTree("clean", "-fdq", ...KEPT);
}

/** The untracked files that would go and the diff of the tracked ones in the tree `inTree` runs git in, or empty when nothing was changed. */
async function leftBy(inTree: InTree): Promise<string> {
  const untracked = await inTree("ls-files", "--others", "--exclude-standard", ...KEPT.map((each) => (each === "-e" ? "-x" : each)));
  const changed = await inTree("diff", "HEAD");
  return [untracked.trim() === "" ? "" : `untracked:\n${untracked.trim()}`, changed.trim()].filter((part) => part !== "").join("\n");
}

function cut(text: string): string {
  const lines = text.split("\n");
  const more = lines.length - JOURNALED_LINES;
  return more > 0 ? [...lines.slice(0, JOURNALED_LINES), `(${more} more lines)`].join("\n") : text;
}
