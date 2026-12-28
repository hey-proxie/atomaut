import { delegate } from "../plugins/rows.ts";
export type { OpenPullHead, OpenPullHeads } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** The operation lives in the GitHub plugin behind the code host's rows; this delegate keeps every caller's import unchanged. */
export const readOpenPullHeads = delegate("readOpenPullHeads");
