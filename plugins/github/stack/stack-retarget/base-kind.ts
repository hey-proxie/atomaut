import type { BaseKind, BaseKindInput, BaseOfRepository, HeadsAtBranch } from "./base-kind.types.ts";

/**
 * Whether the base branch has to be looked for to tell the kind of a base: not for the default branch, nor for a base an open pull request builds on. PURE.
 * @param args the base, the default branch and the pull requests whose head is the base
 * @param args.base the pull request's base branch
 * @param args.defaultBranch the repository's default branch
 * @param args.heads the pull requests whose head is the base
 */
export const isBranchLookupNeeded = ({ base, defaultBranch, heads }: BaseOfRepository): boolean =>
  base !== defaultBranch && heads.every(({ state }) => state !== "OPEN");

/**
 * Whether a pull request from the base merged at the commit the branch is at now, so nothing was pushed since. PURE.
 * @param args the pull requests whose head is the base, and the commit the branch is at
 * @param args.heads the pull requests whose head is the base
 * @param args.branchHead the commit the branch is at now, undefined once deleted
 */
const isMergedAtHead = ({ heads, branchHead }: HeadsAtBranch): boolean =>
  heads.some(({ state, oid }) => state === "MERGED" && oid === branchHead);

/**
 * Whether the base branch's current head must be compared with the default branch: when a pull request from it merged, and its head is not the commit that
 * pull request merged (a squash merge leaves the branch head off the default branch, so the commit the pull request merged settles it without the comparison). PURE.
 * @param args the pull requests whose head is the base, and the commit the branch is at
 * @param args.heads the pull requests whose head is the base
 * @param args.branchHead the commit the branch is at now, undefined once deleted
 */
export const isComparisonNeeded = ({ heads, branchHead }: HeadsAtBranch): boolean =>
  branchHead !== undefined && heads.some(({ state }) => state === "MERGED") && !isMergedAtHead({ heads, branchHead });

/**
 * The kind of a base, from its name, the pull requests whose head it is, the commit its branch is at now (undefined once deleted), and whether that commit is on the default branch.
 * A base merged only when its pull request merged AND the branch has nothing since: an earlier pull request from the same branch name says nothing about the work pushed after it. PURE.
 * @param args the base, the default branch, the pull requests whose head is the base, the commit the branch is at and whether that commit is on the default branch
 * @param args.base the pull request's base branch
 * @param args.defaultBranch the repository's default branch
 * @param args.heads the pull requests whose head is the base
 * @param args.branchHead the commit the branch is at now, undefined once deleted
 * @param args.isHeadOnDefault whether that commit is on the default branch
 */
export function baseKindOf({ base, defaultBranch, heads, branchHead, isHeadOnDefault }: BaseKindInput): BaseKind {
  if (base === defaultBranch || heads.some(({ state }) => state === "OPEN")) return "current";
  const merged = heads.some(({ state }) => state === "MERGED");
  if (branchHead === undefined) return merged ? "merged" : "gone";
  if (!merged) return "kept";
  return isMergedAtHead({ heads, branchHead }) || isHeadOnDefault() ? "merged" : "ahead";
}
