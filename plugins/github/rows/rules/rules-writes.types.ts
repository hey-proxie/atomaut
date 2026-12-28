import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of `ensureLabelIn`. */
export type EnsureLabelInArguments = { repo: string; name: string; run: RowsRun };

/** The arguments of `addLabelToRowIn`. */
export type AddLabelToRowInArguments = { repo: string; number: number; label: string; run: RowsRun };

/** The arguments of `compareShaWithMain`. */
export type CompareShaWithMainArguments = { repo: string; sha: string; run: RowsRun };

/** What `compareShaWithMain` answers. */
export type CompareShaWithMainResult = { status: string; files: string[] };
