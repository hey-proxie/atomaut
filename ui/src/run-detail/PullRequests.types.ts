import type { PullRow, RunBoard } from "./run-detail-model.types.ts";
/** The props of the pull requests list: its rows and the board they sit on. */
export type PullRequestsProps = Readonly<{ rows: readonly PullRow[]; board: RunBoard }>;
