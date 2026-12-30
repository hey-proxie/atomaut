import type { RowsRun } from "../../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The request that lists the open rows of a repository: how many, which JSON fields, and the executor that asks. */
export type OpenRowsRequest = { limit: number; fields: string; run: RowsRun };

/** The request that lists the labels of a repository that start with a prefix. */
export type LabelPrefixRequest = { prefix: string; run: RowsRun };
