import type { HeadOnDefaultCheck } from "../stack-retarget.types.ts";
import type { HeadPull } from "./base-reads.types.ts";

/**
 * What a pull request's base is, as GitHub and the repository say: `current` for the default branch or one an open pull request builds on, `merged` for one
 * whose pull request merged and whose branch has nothing since (or is deleted), `ahead` for one whose pull request merged but whose branch has moved on to work
 * that is not on the default branch, `gone` for a branch that is deleted with nothing merged on it, and `kept` for a branch that exists and no pull request came from.
 */
export type BaseKind = "current" | "merged" | "ahead" | "gone" | "kept";

/** The pull requests whose head is a base branch, and the commit that branch is at now (undefined once deleted). */
export type HeadsAtBranch = { heads: readonly HeadPull[]; branchHead: string | undefined };

/** A base, the repository's default branch, and the pull requests whose head is the base. */
export type BaseOfRepository = { base: string; defaultBranch: string; heads: readonly HeadPull[] };

/** A base's inputs for its kind: {@link BaseOfRepository} with the base's branch head, and whether that commit is on the default branch. */
export type BaseKindInput = BaseOfRepository & { branchHead: string | undefined; isHeadOnDefault: HeadOnDefaultCheck };
