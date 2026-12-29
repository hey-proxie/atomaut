import type { Lane } from "../ownership/lane-ownership.types.ts";
import type { CodeRepository } from "../project/project-config.types.ts";
import type { BranchPullsReader } from "../ticket-mode/pull-opening/stacked-base-check.types.ts";
import type { CommandRead } from "./index.types.ts";
import type { RowBodyReader } from "./region-and-claim-checks.types.ts";

/** A command reader that answers null for a read that fails. */
export type NullableCommandRead = (arguments_: string[]) => string | null;

/** The commit a branch is at in a repository, or null when the repository holds none. */
export type BranchHeadReader = (repository: string, branch: string) => string | null;

/** A pull request's head: the branch it is opened from, and the commit that branch is at. */
export type PrHead = { ref: string; oid: string; };

/** Reads a pull request's head, or null when it cannot be read. */
export type PrHeadReader = (repository: string, number: string) => PrHead | null;

/** Reads the login the pull request is opened as, which throws when it cannot. */
export type LoginReader = () => string;

/** The review-only lanes, or null when they cannot be read. */
export type LanesRead = { lanes: Lane[]; } | null;

/** The login a pull request is opened as, or the reason it could not be read. */
export type LoginOrWhy = { login: string; } | { why: string; };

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

/** The seams of the authorship check: the git reader, the login reader, and the review-only lanes. */
export type AuthorshipDependencies = { git?: CommandRead; login?: LoginReader; lanes?: LanesRead; };

/** The seams of the other-repository check: the invocation, and the readers of the rows and the branches. */
export type OtherRepositoryDependencies = {
  mode: string; rest: string[]; body: string; git?: CommandRead; rowBody?: RowBodyReader;
  rootFiles?: Set<string>; code?: readonly CodeRepository[]; branchHead?: BranchHeadReader;
};

/** The seams of the head-tree check: the git reader, the repository the pull request opens in, and the branch reader. */
export type HeadTreeDependencies = { git?: CommandRead; crossRepo?: string; branchHead?: BranchHeadReader; };

/** The reads of one row's repository: its body, the root files, and the code repositories. */
export type RowRepositoryReads = { rowBody: RowBodyReader; rootFiles?: Set<string>; code: readonly CodeRepository[]; };

/** The reads of the repositories a row's Region entries are read in. */
export type DeclaredRepositoryReads = { declared: string[]; text: string; code: readonly CodeRepository[]; };

/** The reads of one Region entry's repository. */
export type EntryRepositoryReads = { entry: string; text: string; code: readonly CodeRepository[]; };

/** The branch, repository and commit a pull request's other-repository head is checked against. */
export type OtherRepositoryHead = { head: string; repo: string; local: string | null; branchHead: BranchHeadReader; };

/** The reads of a row's repository when the repository is optional: its body, the root files, and the code repositories. */
export type RegionRepositoryReads = { rowBody: RowBodyReader; rootFiles?: Set<string>; code?: readonly CodeRepository[]; };
