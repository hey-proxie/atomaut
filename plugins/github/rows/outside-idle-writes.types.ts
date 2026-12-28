import type { RowsRun } from "../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of creating the label that a triage row carries. */
export type TriageLabelArguments = { repo: string; label: string; description: string; run: RowsRun };
