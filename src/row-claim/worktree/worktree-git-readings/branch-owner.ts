/**
 * Whose branch a name is: the row its number points at, what that row's claim record says, and the remedy for one this row does not own.
 */

import { claimedBranchesOf, claimRecordFrom, claimRecordSession, fetchClaimComments } from "../../claim-record-reading.ts";
import type { defaultRun } from "../../claim-runners-and-vocabulary.ts";
import { doesGitRefExist } from "./git-refs.ts";

/**
 * Is the existing local `branch` this row's own work, to be adopted in place rather than refused? Yes when an earlier claim record of the row names it, or when its trailing number is this row's and origin holds it.
 * A claim record that cannot be read is "no": the owner is unknown, so the refusal stands.
 * @param branch the local branch
 * @param issueNumber the row
 * @param run the function that runs commands
 */
export function isOwnRowBranch(branch: string, issueNumber: number, run: typeof defaultRun): boolean {
  try {
    if (claimedBranchesOf(fetchClaimComments(issueNumber)).includes(branch)) return true;
    return rowNumberOfBranch(branch) === issueNumber
      && doesGitRefExist(["ls-remote", "--exit-code", "--heads", "origin", branch], { absentStatus: 2, what: `branch ${branch} on origin` }, run);
  } catch {
    return false;
  }
}

/**
 * The row a branch name is for: its trailing `-<n>`, where the standard `agent/<slug>-<repo>-<n>` form ends.
 * @param branch the branch name
 * @returns the row number, or `null` when the name carries none
 */
export function rowNumberOfBranch(branch: string): number | null {
  const match = /-(\d+)$/.exec(branch);
  return match ? Number(match[1]) : null;
}

/**
 * Who a branch belongs to, as far as the tracker records: the claim record of the row its trailing number names.
 * A read that fails says so; it is never turned into an owner or into "nobody".
 * @param branch the branch whose owner is asked for
 */
export function branchOwnerText(branch: string): string {
  const row = rowNumberOfBranch(branch);
  if (row === null) return "its name carries no row number, so there is no claim record to name an owner";
  return recordedOwnerText(branch, row);
}

function recordedOwnerText(branch: string, row: number): string {
  try {
    return claimRecordOwnerText(branch, row);
  } catch (error) {
    return `row #${row}'s claim record could not be read: ${(error as Error).message}`;
  }
}

function claimRecordOwnerText(branch: string, row: number): string {
  const comments = fetchClaimComments(row);
  const session = claimRecordSession(comments);
  if (session && claimRecordFrom(comments).branch === branch) return `row #${row}'s claim record names \`${session}\``;
  return `row #${row}'s newest claim record does not name this branch`;
}

/**
 * The remedy that works for an existing local branch this row does not own. A branch carrying this row's number that origin does not hold is pushed, and a pushed one is adopted; any other is another row's work, which that row keeps or which is deleted if nothing on it is wanted.
 * @param branch the local branch
 * @param issueNumber the row
 * @returns the remedy line
 */
export function localBranchRemedy(branch: string, issueNumber: number): string {
  if (rowNumberOfBranch(branch) === issueNumber) {
    return ` Its trailing -${issueNumber} is this row's and origin does not hold it: push it (\`git push origin ${branch}\`) and claim again, `
      + `and it is adopted as this row's own work. If the number is a coincidence, delete it (\`git branch -D ${branch}\`) and claim again.`;
  }
  return " Its name is not this row's and no claim record of this row names it: leave it to the row it belongs to, or, if nothing on it is "
    + `wanted, delete it (\`git branch -D ${branch}\`) and claim again.`;
}
