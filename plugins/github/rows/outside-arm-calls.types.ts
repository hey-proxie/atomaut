import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of making an approved draft ready for review, or with `undo` putting it back to a draft. */
export type ReadyPullRequestArguments = { number: number; repo: string; run: RowsRun; undo?: boolean };
