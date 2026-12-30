import type { CodeRepository } from "../../project/project-config.types.ts";
import type { CommandRead } from "../index.types.ts";
import type { RowBodyReader } from "../region-and-claim-checks.types.ts";
import type { BranchHeadReader } from "../tree-and-author-refusals.types.ts";

/** The seams of the other-repository check: the invocation, and the readers of the rows and the branches. */
export type OtherRepositoryDependencies = {
  mode: string; rest: string[]; body: string; git?: CommandRead; rowBody?: RowBodyReader;
  rootFiles?: Set<string>; code?: readonly CodeRepository[]; branchHead?: BranchHeadReader;
};

/** The reads of one row's repository: its body, the root files, and the code repositories. */
export type RowRepositoryReads = { rowBody: RowBodyReader; rootFiles?: Set<string>; code: readonly CodeRepository[]; };

/** The reads of the repositories a row's Region entries are read in. */
export type DeclaredRepositoryReads = { declared: string[]; text: string; code: readonly CodeRepository[]; };

/** The reads of one Region entry's repository. */
export type EntryRepositoryReads = { entry: string; text: string; code: readonly CodeRepository[]; };

/** The reads of a row's repository when the repository is optional: its body, the root files, and the code repositories. */
export type RegionRepositoryReads = { rowBody: RowBodyReader; rootFiles?: Set<string>; code?: readonly CodeRepository[]; };
