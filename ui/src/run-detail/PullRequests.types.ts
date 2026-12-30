import type { RunBoard } from "./run-detail-model.types.ts";
import type { PullRow } from "./run-detail-model/pull-rows.types.ts";
/** The props of the pull requests list: its rows and the board they sit on. */
export type PullRequestsProps = Readonly<{ rows: readonly PullRow[]; board: RunBoard }>;
