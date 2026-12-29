import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The arguments of a read of a pull request's fields: the repository, the pull request's number, the `--json` list, and the executor that asks. */
export type PullRequestFieldsRequest = { repo: string; number: number | string; fields: string; run: RowsRun };
