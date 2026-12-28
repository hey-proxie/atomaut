import type { RowsRun as Run } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of `commentOnIssue`. */
export type CommentOnIssueArguments = { repo: string; issue: number | string; body: string; run: Run };
