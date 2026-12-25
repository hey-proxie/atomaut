import type { RequestRow } from "./sources/requests.types.ts";

import type { Source } from "./watch.types.ts";

export type Context = Pick<Parameters<Source["observe"]>[0], "now" | "history"> & { repo: string };

/** The rows of requests a test source gives: a list, or a promise of one. */
export type RequestRowsOf = () => RequestRow[] | Promise<RequestRow[]>;
