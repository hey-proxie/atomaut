import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** A row's blocked-by edges as `gh issue view --json blockedBy` returns them. */
export type BlockedByRow = { blockedBy?: { nodes?: unknown; totalCount?: unknown } } | null;

/** The arguments of a read of one row, by its number, in one repository. */
export type RowOfRepositoryArguments = { repo: string; number: number; run: RowsRun };

/** A label as the API names it. */
export type LabelName = { name: string };

/** The arguments of a read or write that names a pull request by its number, which may be given as text. */
export type PullRefArguments = { repo: string; number: string | number; run: RowsRun };

/** The arguments of a read that names a pull request by its number as text. */
export type PullReadArguments = { repo: string; number: string; run: RowsRun };

/** A comment as the reads of a pull request keep it: its body only. */
export type CommentBody = { body: string };

/** The arguments of a comment posted on a pull request. */
export type CommentOnPullArguments = { repo: string; number: string | number; body: string; run: RowsRun };

/** The arguments of the adding of labels to a pull request. */
export type AddLabelsArguments = { repo: string; number: string; labels: readonly string[]; run: RowsRun };

/** What may be given to the arming of a pull request besides the request: the sleep between reads, how many reads, how far apart, and where a read is said. */
export type ArmMergeSeams = { sleep?: (ms: number) => unknown; attempts?: number; intervalMs?: number; error?: (line: string) => void };

/** The arguments of one page of the runs of a workflow on the main branch. */
export type TrunkRunsPageArguments = { repo: string; workflow: string; page: number; perPage: number; run: RowsRun };

/** The arguments of the jump of a pull request to the front of the merge queue. */
export type JumpToFrontArguments = { id: string; headOid: string; run: RowsRun };

/** A check or a read that runs for its effect and returns nothing. */
export type SilentWork = () => void;

/** The outcome of an arm: whether it armed the pull request, and the reason it did or did not. */
export type ArmOutcome = { armed: boolean; reason: string };

/** Where a line that says what went wrong is written. */
export type ErrorSink = (line: string) => void;
