import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a disarm of a pull request, by its number as text. */
export type PullDisarmArguments = { number: string; repo: string; run: RowsRun };
