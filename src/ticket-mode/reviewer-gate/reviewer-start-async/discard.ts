// @ts-check
/** What a reviewer left changed in its tree, thrown away before the next start puts the tree at a head (HEY-706). */

import { lstat } from "node:fs/promises";
import { join } from "node:path";

import type { DiscardRequest, InTree } from "./discard.types.ts";

/** The most lines of a discarded diff the journal is given. */
const JOURNALED_LINES = 20;

/** The untracked files that stay: what a verdict or a blocked note is written as, and linked packages. */
const KEPT = ["node_modules", "*.md", "*.markdown", "*.txt", "*.json"];

/** {@link KEPT} as the exclusions of the git command whose exclude flag is `flag`. */
const keptBy = (flag: "-e" | "-x"): string[] => KEPT.flatMap((pattern) => [flag, pattern]);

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
  await inTree("clean", "-fdq", ...keptBy("-e"));
}

/** The untracked files that would go and the diff of the tracked ones in the tree `inTree` runs git in, or empty when nothing was changed. */
async function leftBy(inTree: InTree): Promise<string> {
  const untracked = await inTree("ls-files", "--others", "--exclude-standard", ...keptBy("-x"));
  const changed = await diffOf(inTree);
  return [untracked.trim() === "" ? "" : `untracked:\n${untracked.trim()}`, changed.trim()].filter((part) => part !== "").join("\n");
}

/** The diff of the tracked files in the tree `inTree` runs git in, or that it could not be read: a diff too large to hold must not keep the tree from being reset. */
async function diffOf(inTree: InTree): Promise<string> {
  try {
    return await inTree("diff", "HEAD");
  } catch {
    return "(the diff could not be read)";
  }
}

function cut(text: string): string {
  const lines = text.split("\n");
  const more = lines.length - JOURNALED_LINES;
  return more > 0 ? [...lines.slice(0, JOURNALED_LINES), `(${more} more lines)`].join("\n") : text;
}
