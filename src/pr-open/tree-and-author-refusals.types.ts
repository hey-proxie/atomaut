import type { BranchPullsReader } from "../ticket-mode/pull-opening/stacked-base-check.types.ts";
import type { CommandRead } from "./index.types.ts";

/** A command reader that answers null for a read that fails. */
export type NullableCommandRead = (arguments_: string[]) => string | null;

/** The commit a branch is at in a repository, or null when the repository holds none. */
export type BranchHeadReader = (repository: string, branch: string) => string | null;

/** A pull request's head: the branch it is opened from, and the commit that branch is at. */
export type PrHead = { ref: string; oid: string; };

/** Reads a pull request's head, or null when it cannot be read. */
export type PrHeadReader = (repository: string, number: string) => PrHead | null;

/** The commit a branch is at in a repository, or the reason it could not be read. */
export type CommitOrWhy = { commit: string | null; } | { why: string; };

/** The seams of the edit-tree check: the git reader and the reader of the pull request's head. */
export type EditTreeDependencies = { git?: CommandRead; prHead?: PrHeadReader; branchPulls?: BranchPullsReader; };

/** The readers a pull request's head is compared through. */
export type TreeReaders = { git: CommandRead; branchPulls?: BranchPullsReader; };

/** The pull request an `edit` names: its head, its repository, and the number as given. */
export type NamedPull = { head: PrHead; repository: string; selector: string; };

/** What is asked for this tree's branch's own pull request: the branch, the named one's head, and the repository. */
export type OwnPullAsked = { branch: string | null; head: PrHead; repository: string; };

/** The seams of the head-tree check: the git reader, the repository the pull request opens in, and the branch reader. */
export type HeadTreeDependencies = { git?: CommandRead; crossRepo?: string; branchHead?: BranchHeadReader; };

/** The branch, repository and commit a pull request's other-repository head is checked against. */
export type OtherRepositoryHead = { head: string; repo: string; local: string | null; branchHead: BranchHeadReader; };
