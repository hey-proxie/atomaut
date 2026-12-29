import type { CodeHost } from "../contracts/code-host.types.ts";
import type { RowsRun, SinceRead } from "../contracts/code-host-rows/record-shapes.types.ts";

/** A call the watched rows noted: the operation it was made to and the request it was made with. */
export type WatchedCall = { op: string; request: WatchedRequest };

/** The fields a test reads of a noted request: whichever of them the operation was made with. */
export type WatchedRequest = WatchedFields | (WatchedFields & { cursor: string | null });

/** The fields every noted request is read by; a paged read also carries its `cursor`, `null` on the first page. */
export type WatchedFields = {
  repo?: string; owner?: string; number?: number | string; issue?: number | string; id?: number | string; label?: string; body?: string; path?: string;
  workflow?: string; project?: number; ask?: SinceRead; add?: string[]; remove?: string[]; labels?: string[];
  state?: string; select?: string; since?: string; title?: string; row?: number | string; categoryId?: string; repositoryId?: string; discussionId?: string; run?: RowsRun;
};

/** A fake code host's operation, as the watch wraps it: any arguments in, anything out. */
export type RowOperation = (...given: unknown[]) => unknown;

/** A fake code host with its rows watched, and the calls the watch noted. */
export type WatchedRows = { host: CodeHost; calls: WatchedCall[] };

/** A fake code host's operation as the watch calls it, with the request it notes. */
export type WatchedOperation = (...given: WatchedRequest[]) => unknown;
