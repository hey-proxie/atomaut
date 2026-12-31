// @ts-check
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { poolFromRateLimitField, poolFromResponse, rawResponse } from "../../gh/api-pool.ts";
import { WindowCutShortError } from "../../ticket-port/window-cut-short.ts";
import type { RowsReadHelpers } from "../contracts/code-host-rows/record-shapes.types.ts";

/**
 * The three leaves read nothing of the project's declaration, so a program that reads rows by label loads them on a host with no project.
 */
export const rowsReadHelpers =(): RowsReadHelpers => ({
  claimLabel: CLAIM_LABEL,
  pool: { fromResponse: (raw) => poolFromResponse(raw), rawResponse, fromRateLimitField: poolFromRateLimitField },
  WindowCutShort: WindowCutShortError,
});
