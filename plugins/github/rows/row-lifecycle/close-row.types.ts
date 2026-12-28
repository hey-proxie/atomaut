import type { RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a close of a row with a comment: the row's number, its repository, the comment, and the executor. */
export type CloseRowArguments = { row: number; repo: string; comment: string; run: Run };
