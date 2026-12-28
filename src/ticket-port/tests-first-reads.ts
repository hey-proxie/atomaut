import { delegate } from "../plugins/rows.ts";
export type { TestsFirstFacts } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/**
 * The operation lives in the GitHub plugin, behind the code host's rows.
 * This file keeps the import path, so a caller's import does not change.
 */
export const testsFirstReadsOf = delegate("testsFirstReadsOf");
