/**
 * The types of the stop hook's bound: the seams it reads and writes through, the blocks it reads from the row, and the row's reads.
 */
import type { Declaration, Gh, RowComment, RowLook } from "../worker-state/index.types.ts";

/** The seams the bound reads and writes through: the `gh` runner, the trackers, the clock, the state directory and the two label prefixes. */
export type BoundSeams = {
  gh: Gh; trackers: readonly { key: string; repo: string }[]; now: number; stateDir: string; answerPrefix: string; sessionPrefix: string;
};

/** The row reads of one declaration: `look` reads a row through `gh`, and `labels` gives the labels of the row it read last. */
export type RowReads = { look: RowLook; labels: () => string[]; };

/** A row a declaration resolved to: its declaration, and the comments the row carries. */
export type ResolvedRow = { declaration: Declaration; comments: RowComment[]; };

/** The earlier block a worker left on its row that an answer has since cleared: its reason, and the seat it was owed to. */
export type AnsweredBlock = { reason: string; to: string; };

/** The reason an earlier block gave, which is all the bound reads of an answered block. */
export type AnsweredReason = { reason: string; };

/** What the bound writes for a row: the row it resolved, the answered block before it, if any, and the seams. */
export type BoundBlock = { resolved: ResolvedRow; answered: AnsweredBlock | null; seams: BoundSeams; };

/** The arguments of `answeredBlockOf`: the row's comments, the worker's session, the row's labels and the answer label prefix. */
export type AnsweredBlockArguments = { comments: RowComment[]; session: string; labels: string[]; answerPrefix: string; };

/** A `BLOCKED` comment a worker left on its row that owes an answer: when it was posted (NaN when unreadable), its reason and the seat it is owed to. */
export type OwedBlock = { at: number; reason: string; to: string; };
