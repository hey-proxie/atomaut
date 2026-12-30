// @ts-check
/**
 * Imports nothing, on purpose: the work gate imports this rule before any `pnpm install` or build, so it may not drag a module
 * graph behind it.
 */
import type { RowBranchHead, RowBranchInListing } from "./row-branch-rule.types.ts";

/**
 * The listing this rule parses. `git ls-remote --heads origin` SPENDS NO GraphQL and is not an API call
 * at all, which is the entire reason this detection can exist: the board goes stale precisely when the
 * pool is exhausted and no pull request could be opened, so a detector that spent the pool would be blind
 * in the same outage that produces the defect.
 *
 * It does not decide what a failed listing means: `row-claim.ts` throws, since a claim must refuse rather than guess, and
 * `work-gate.ts` degrades to not asked, since a tick must neither invent a condition nor stop offering rows.
 * @type {readonly string[]}
 */
export const LS_REMOTE_ARGS: readonly string[] = Object.freeze(["ls-remote", "--heads", "origin"]);

/**
 * PURE. The branches in that listing that belong to ONE row -- #2014's shape, unchanged, and the shape
 * `row-claim.test.ts` already pins.
 * @param listing raw stdout of `git ls-remote --heads origin`
 * @param issueNumber the row number to match
 */
export function branchesForRow(listing: string, issueNumber: number): RowBranchHead[] {
  return rowBranchesInListing(listing)
    .filter((b) => b.row === issueNumber)
    .map(({ branch, head }) => ({ branch, head }));
}

/**
 * PURE. Every head in an `ls-remote --heads` listing whose name ends `-<digits>`, with the row number
 * that trailing group names.
 *
 * A TRAILING NUMBER IS A CLAIM ABOUT THE ROW, NOT A PROOF. `agent/<slug>-<n>` is this repo's branch
 * convention and the only machine-readable link between a branch and a row that costs nothing to read;
 * a branch whose name merely ends in a number that happens to match is a coincidence this rule cannot
 * tell from the real thing, and both callers say so in their own words rather than pretending otherwise.
 *
 * The rule has one copy, read by both `row-claim.ts` and `work-gate.ts`, because a second copy would drift.
 *
 * @param listing raw stdout of `git ls-remote --heads origin`
 */
export function rowBranchesInListing(listing = ""): RowBranchInListing[] {
  return listing.split("\n").flatMap((line) => {
    const match = /^(\S+)\s+refs\/heads\/(\S+)$/.exec(line.trim());
    const trailing = match && /-(\d+)$/.exec(match[2]);
    return trailing ? { branch: match[2], head: match[1], row: Number(trailing[1]) } : [];
  });
}
