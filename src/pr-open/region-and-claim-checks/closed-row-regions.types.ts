import type { ClosesReference } from "../../acceptance-commands/command-classes-and-declarations.ts";
import type { CodeRepository } from "../../project/project-config.types.ts";
import type { TreeRoot } from "../../region-paths/tree-root.types.ts";
import type { RegionRow, RowBodyReader } from "../region-and-claim-checks.types.ts";

/** One row read for its paths: the row, or why it could not be read. */
export type RowRead = { kind: "row"; row: RegionRow; paths: string[]; } | { kind: "unread"; why: string; } | { kind: "no-section"; row: string; };

/** A row's body as text, or the reason it could not be read. */
export type RowText = { text: string; } | { why: string; };

/** The identity of a tree: its key in the project's declaration, and its repository. */
export type TreeIdentity = { key: string; repo: string | undefined; };

/** What the Region check reads for the rows of a body, with the code repositories asked for when none is given. */
export type RegionReads = { rowBody: RowBodyReader; root: Partial<TreeRoot>; tree: TreeIdentity; code?: readonly CodeRepository[]; };

/** What reading one row needs: the readers, the tree, and the code repositories. */
export type RowReads = { rowBody: RowBodyReader; root: Partial<TreeRoot>; tree: TreeIdentity; code: readonly CodeRepository[]; };

/** The rows read so far: the union of their Region paths, and the rows themselves. */
export type RegionAccumulator = { union: Set<string>; rows: RegionRow[]; };

/** What the path of a row's Region entries is read from. */
export type RegionPathReads = { declared: string[]; text: string; reference: ClosesReference; tree: TreeIdentity; };

/** What the repositories of a row's Region entries are read from. */
export type RepositoryReads = { declared: string[]; text: string; code: readonly CodeRepository[]; };
