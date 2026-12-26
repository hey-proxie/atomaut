import type { CodeHost } from "../contracts/code-host.types.ts";

/** A call the watched rows noted: the operation it was made to and the request it was made with. */
export type WatchedCall = { op: string; request: any };

/** A fake code host's operation, as the watch wraps it: any arguments in, anything out. */
export type RowOperation = (...given: unknown[]) => unknown;

/** A fake code host with its rows watched, and the calls the watch noted. */
export type WatchedRows = { host: CodeHost; calls: WatchedCall[] };
