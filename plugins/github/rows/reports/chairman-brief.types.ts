import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a brief the chairman posts on a pull request: its repository, number, label, body, and the executor. */
export type ChairmanBriefArguments = { repo: string; number: number; label: string; body: string; run: RowsRun };
