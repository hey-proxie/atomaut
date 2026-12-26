/**
 * The types of the `blocked` declaration's application: the dependencies it writes through, and the lines it returns.
 */
import type { BlockerWriter } from "../ticket-port/port.types.ts";
import type { Declaration, Gh, RowComment } from "./index.types.ts";

/** What `applyBlocked` writes through: the code host, the tracker, the answer prefix, the blocker writer and the row's comments. */
export type BlockedApplyDependencies = {
  gh: Gh; tracker: string; answerPrefix: string; writer: BlockerWriter; comments?: RowComment[];
};

/** The native `blockedBy` edge path's dependencies: as `BlockedApplyDependencies`, with the comments always given. */
export type BlockerEdgeDependencies = {
  gh: Gh; tracker: string; answerPrefix: string; writer: BlockerWriter; comments: RowComment[];
};

/** The label path's dependencies: the code host, the tracker, the answer prefix and the row's comments. */
export type LabelDependencies = {
  gh: Gh; tracker: string; answerPrefix: string; comments: RowComment[];
};

/** The lines the command prints, and the declaration as it must be written. */
export type BlockedOutcome = {
  lines: string[]; declaration: Declaration;
};

/** The target of one blocker edge: the row, the repository it waits on and the row it waits on. */
export type BlockerEdgeTarget = {
  scope: string; row: string; onRepository: string; waitsOn: string;
};

/** The comment that carries the reason on a row: the code host, the repository, the row and the text. */
export type ReasonComment = {
  gh: Gh; tracker: string; row: string; body: string;
};
