/**
 * Whether a merged pull request's own branch history shows it had to bring main in before it finished.
 */

import { git } from "../checkout-commands.ts";
import type { MergedPull } from "./merge-reconciliation.types.ts";

/**
 * Whether a merged PR's own branch history holds a merge commit bringing main in before it finished. GitHub keeps
 * no record of a merged PR's conflicts, so this structural signal is the only durable one, and a routine sync
 * produces the same shape as a conflict's resolution. It therefore answers "needed to reconcile", never "had a
 * textual conflict".
 *
 * It is null, never false, when the merge commit cannot be inspected, since folding that into no conflict would
 * print a clean zero. A squash or rebase merge has one parent and nothing to compare.
 *
 * @param pr the merged pull request, with its merge commit
 * @param pr.number the pull request's number
 * @param pr.mergeCommit the merge commit, when GitHub reports one
 * @param pr.mergeCommit.oid the merge commit's id
 */
export function mergedPRNeededReconciliation(pr: MergedPull): boolean | null {
  const sha = pr.mergeCommit?.oid;
  if (!sha) return null;
  const parents = parentsOf(sha);
  if (parents === null) return null;
  if (parents.length !== 2) return false;
  const [previousMain, branchHead] = parents;
  return mergesBetween(previousMain, branchHead);
}

function parentsOf(sha: string): string[] | null {
  try {
    return git(["show", "--no-patch", "--format=%P", sha]).split(/\s+/).filter(Boolean);
  } catch {
    return null;
  }
}

function mergesBetween(previousMain: string, branchHead: string): boolean | null {
  try {
    return isMergedInto(git(["merge-base", previousMain, branchHead]), branchHead);
  } catch {
    return null;
  }
}

function isMergedInto(base: string, branchHead: string): boolean {
  const merges = git(["log", "--merges", "--format=%H", `${base}..${branchHead}`]);
  return merges.trim().length > 0;
}
