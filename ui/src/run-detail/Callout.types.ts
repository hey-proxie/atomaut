import type { RunBoard } from "./run-detail-model.types.ts";
import type { Callout as CalloutView } from "./run-detail-model/callout.types.ts";
import type { MergeRow } from "./run-detail-model/merge-row.types.ts";
/** The props of the Current state callout: the board, the callout's words, and the merge row, or null. */
export type CalloutProps = Readonly<{ board: RunBoard; callout: CalloutView; merge: MergeRow | null }>;

/** The props of the merge row beneath the callout: the board and the row. */
export type MergeProps = Readonly<{ board: RunBoard; row: MergeRow }>;
