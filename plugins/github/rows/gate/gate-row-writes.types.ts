import type { AimedRun, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a comment posted on a row, in the repository the call is aimed at. */
export type CommentOnRowArguments = { number: number | string; body: string; aim?: string; run: AimedRun };

/** The arguments of a call that names one row by its number. */
export type RowRefArguments = { number: number | string; run: RowsRun };

/** The arguments of a change of one label on a row. */
export type RowLabelArguments = { number: number | string; label: string; run: RowsRun };

/** The arguments of the replacement of a row's body. */
export type RowBodyArguments = { number: number | string; body: string; run: RowsRun };

/** The arguments of the creation or update of a label. */
export type EnsureLabelArguments = { name: string; description: string; run: RowsRun };

/** The arguments of the filing of a row with one label. */
export type FileLabelledRowArguments = { title: string; label: string; body: string; run: RowsRun };

/** The arguments of the adding of a label to a row through the labels endpoint. */
export type AddLabelByApiArguments = { repo: string; number: number; label: string; run: RowsRun };

/** The arguments of the marking of a pull request ready for review. */
export type MarkPullReadyArguments = { number: number | string; repo?: string; run: RowsRun };

/** The arguments of the adding of an issue to a project. */
export type AddRowToProjectArguments = { owner: string; projectNumber: number; url: string; run: RowsRun };

/** The arguments of the setting of a project item's status. */
export type SetProjectStatusArguments = AddRowToProjectArguments & { status: string };
