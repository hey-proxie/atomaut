// @ts-check
/** Imports only node built-ins: `atomaut update` runs on a machine that declares no project, and a project-config import would fail there. */
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";

/**
 * git's own mechanism for telling a linked worktree from the repository it belongs to: the primary's
 * `.git` is a real directory, a linked worktree's is a text file. Never a guess from the path.
 *
 * @param worktreePath the checkout's directory, whose `.git` entry is read
 */
export function isPrimaryWorktree(worktreePath: string): boolean {
  const gitPath = join(worktreePath, ".git");
  if (!existsSync(gitPath)) return false;
  return lstatSync(gitPath).isDirectory();
}
