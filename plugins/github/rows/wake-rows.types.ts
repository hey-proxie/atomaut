import type { RowCommentRead } from "../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The title and the comments of a row, as `titleAndCommentsOf` reads them. */
export type TitleAndComments = { title: string; comments: RowCommentRead[] };

/** The arguments of a read of a row's state, in the repository the call is aimed at when none is named. */
export type RowStateArguments = { number: number; repo?: string; run: RowsRun };

/** The arguments of closing a row of the repository the call is aimed at, leaving a comment on it. */
export type HomeRowCloseArguments = { number: number; comment: string; run: RowsRun };

/** The arguments of filing a row that carries labels. */
export type RowFilingArguments = { title: string; body: string; labels: readonly string[]; run: RowsRun };

/** The arguments of a read of the last event that put a label on a row or took it off. */
export type RowLabelEventArguments = { number: number; label: string; run: RowsRun };

/** The arguments of a read of the comments of a row that carry a marker. */
export type RowMarkerArguments = { number: number; marker: string; run: RowsRun };

/** The arguments of a read of the first comment of a row whose body starts with a prefix. */
export type FirstCommentArguments = { repo: string; number: number; prefix: string; pageSize: number; run: RowsRun };

/** The arguments of a REST read, given as the arguments that follow `gh api`. */
export type RestArgumentsRead = { args: string[]; run: RowsRun };

/** The runner the plugin gives a caller that names a bound, which is refused when the plugin gives none. */
export type WakeRunners = { ownRunWithin(timeoutMs: number, options?: { withoutGitEnv?: boolean }): RowsRun };

/** The state of an issue or pull request (open or not) and its label names, as the REST issue read gives them. */
export type IssueStateAndLabels = { open: boolean; labels: string[] };
