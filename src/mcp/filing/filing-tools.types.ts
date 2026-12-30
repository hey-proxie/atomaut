import type { ActionDependencies } from "../action-tools/action-tool.types.ts";

/** The clock the filing tools read: the time in milliseconds. */
export type Clock = () => number;

/** What the filing tools need: the board, and the clock for how long ago a mark was made. */
export type FilingDependencies = ActionDependencies & Readonly<{ now?: Clock }>;

/** The held filings a call names, as the routes take them: one `id`, which a board older than HEY-265 also takes, or several `ids`. */
export type FilingReference = Readonly<{ id: string }> | Readonly<{ ids: readonly string[] }>;

/** The filing groups the `filings` tool answers with when it is asked for detail. */
export type FilingsDetail = Readonly<{ groups: readonly Readonly<{ id: string }>[] }>;
