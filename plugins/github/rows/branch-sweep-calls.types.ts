import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of openPullNumberOfBranch. */
export type OpenPullNumberOfBranchArguments = { repo: string; branch: string; run: RowsRun };

/** The arguments of pullHeadRefsPageOf. */
export type PullHeadRefsPageArguments = { repo: string; page: number; pageSize: number; run: RowsRun };

/** The arguments of openPullsForSweep. */
export type OpenPullsForSweepArguments = { limit: number; run: RowsRun };

/** The arguments of commentOnCheckoutPull. */
export type CommentOnCheckoutPullArguments = { number: number; body: string; run: RowsRun };

/** The arguments of closeCheckoutPull. */
export type CloseCheckoutPullArguments = { number: number; run: RowsRun };

/** The arguments of pullsListedForStop. */
export type PullsListedForStopArguments = { repo: string; limit: number; run: RowsRun };

/** The `number` of the first pull request a branch has, as `gh pr list` prints it. */
export type ListedPullNumber = { number: number };

/** The `parsed` answer of a JSON read, when the text was JSON. */
export type ParsedJson = { parsed: unknown };

/** The `ref` of one entry of a page of pull requests, as the projection prints it: unchecked. */
export type ListedHeadRef = { ref?: unknown };
