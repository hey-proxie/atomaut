// @ts-check
import { poolFromRateLimitField, poolFromResponse, rawResponse } from "../gh/api-pool.ts";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { WindowCutShort } from "../ticket-port/window-cut-short.ts";
import type { RowsReadHelpers } from "./contracts/code-host-rows.ts";

/**
 * The three leaves read nothing of the project's declaration, so a program that reads rows by label loads them on a host with no project.
 */
export const rowsReadHelpers =(): RowsReadHelpers => ({
  claimLabel: CLAIM_LABEL,
  pool: { fromResponse: (raw) => poolFromResponse(raw), rawResponse, fromRateLimitField: poolFromRateLimitField },
  WindowCutShort,
});
