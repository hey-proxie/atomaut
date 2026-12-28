import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read of one pull request of a repository, whose number is given as text. */
export type SweepPullArguments = { repo: string; number: string; run: RowsRun };
