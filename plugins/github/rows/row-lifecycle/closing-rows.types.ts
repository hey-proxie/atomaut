import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.types.ts";
import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { RowsClosing } from "../../../../src/plugins/contracts/code-host-rows-closing.types.ts";

/** What `gh issue view` prints for a row, as the closing reads use it. */
export type IssueViewRead = { state: string; body?: string; labels?: { name: string }[]; comments?: { id: string; url: string; body: string; createdAt: string }[] };

/** The arguments of `consumerFileTextOf`. */
export type ConsumerFileTextOfArguments = { repo: string; path: string; ref?: string; run: RowsRun };

/** The arguments of `claimedRowsWithComments`. */
export type ClaimedRowsWithCommentsArguments = { repo: string; label: string; count: number; window: number; run: RowsRun };

/** A row with its comments, as the closing reads give it. */
export type RowWithCommentsRead = { number: number; comments: { totalCount: number; nodes: RowComment[] } };

/** The arguments of `addSubIssueTo`. */
export type AddSubIssueToArguments = { repo: string; parent: number; child: number; run: RowsRun };

/** The arguments of `addBlockedByEdge`. */
export type AddBlockedByEdgeArguments = { repo: string; row: number; blocker: number; run: RowsRun };

/** The arguments of `fileRowInMilestone`. */
export type FileRowInMilestoneArguments = { repo: string; title: string; body: string; labels: readonly string[]; milestone: string | null; run: RowsRun };

/** What `rowStateAndLabelsOf` answers. */
export type RowStateAndLabelsOfResult = { state: string; labels: string[] };

/** What `rowNumberStateAndLabelsOf` answers. */
export type RowNumberStateAndLabelsOfResult = { number: number; state: string; labels: string[] };

/** The arguments of `closeCompletedRow`. */
export type CloseCompletedRowArguments = { repo: string; row: number; comment: string; run: RowsRun };

/** A comment of a row as the claim record is read from it. */
export type RowComment = ReturnType<RowsClosing["commentsOfRowIn"]>[number];

/** The operations of this section. */
export type ClosingRows = Pick<CodeHostRows, keyof RowsClosing>;
