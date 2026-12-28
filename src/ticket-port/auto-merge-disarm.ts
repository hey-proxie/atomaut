/**
 * The operation lives in the GitHub plugin (`plugins/github/rows/pulls/auto-merge-disarm.ts`) behind the code host's `rows`; this file is core's delegate, so a caller's import does not change (`src/plugins/rows.ts`).
 */
import { delegates } from "../plugins/rows.ts";
export type { DisarmSeat } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

export const { readDisarmSeat, disableAutoMergeOf } = delegates("readDisarmSeat", "disableAutoMergeOf");
