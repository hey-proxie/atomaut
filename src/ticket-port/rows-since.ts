import { delegates, rows } from "../plugins/rows.ts";
export type { SinceRead, Page } from "../plugins/contracts/code-host-rows.ts";

/** The code host's operations, delegated here so that a caller's import does not change. */
export const { sincePageArgs, isSinceRead, parsePage, foldPage, readRowsSince, asListJson, readMergedPullRequests } = delegates("sincePageArgs", "isSinceRead", "parsePage", "foldPage", "readRowsSince", "asListJson", "readMergedPullRequests");

export { WindowCutShort } from "./window-cut-short.ts";

/** How many rows a connection page holds, which a caller sizing a window by pages needs: the code host's. */
export const sincePageSize = (): number => rows().sincePageSize;
