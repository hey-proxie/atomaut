/** The operation lives in the GitHub plugin behind the code host's `rows`; this file is core's delegate, so a caller's import does not change (`src/plugins/rows.ts`). */
import { delegates } from "../plugins/rows.ts";
export type { ApprovalFacts } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

export const { latestApprovals, approvalFactsOf } = delegates("latestApprovals", "approvalFactsOf");
