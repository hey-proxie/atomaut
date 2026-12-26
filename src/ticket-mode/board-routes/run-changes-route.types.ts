import type { LastEvent } from "../stalls/detect.types.ts";
import type { PaperworkHold } from "../paperwork/held-now.types.ts";
import type { SendBackCounts } from "../paperwork/send-backs.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.ts";

/** What the route reads through: the board's clock, its queue (absent on a board that serves none) and, when its pool reads them, when each run's transcripts last grew. */
export type RunChangesDependencies = Readonly<{ now: () => number; queue?: () => Queue; stateDir?: string; transcriptAt?: (entry: Entry) => number | null }>;

/** One event of a run's log, with the key of the run's ticket. */
export type RunChange = RunEvent & Readonly<{ key: string }>;

/** The state reads of a board that keeps one: the send-backs and the paperwork holds, each null when its record cannot be read; or none at all on a board that keeps no state directory. */
export type StateReads = { sendBacks: SendBackCounts | null; paperworkHolds: readonly PaperworkHold[] | null; } | { sendBacks?: never; paperworkHolds?: never; };

/** What the route answers: the changes, oldest first, and by ticket key the newest thing each starting or running run did, and the state reads (see {@link StateReads}). */
export type RunChangesRead = Readonly<{ changes: readonly RunChange[]; latest: Readonly<Record<string, LastEvent>>; }> & StateReads;

/** The request as the route is asked it: its method, its path and its query. */
export type RunChangesRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;
