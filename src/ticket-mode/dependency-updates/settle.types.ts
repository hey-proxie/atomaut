import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import type { Filed, Requested } from "./filed.types.ts";

/** A request whose writer run has finished: its key, the request as it was recorded, and the run that ended. */
export type RequestEnd = Readonly<{ key: string; entry: Requested; run: WriterRun }>;

/** The attempts a failed request has had, and the reason its last run made no ticket. */
export type FailedAttempt = Readonly<{ attempts: number; reason: string }>;

/** A ticket a finished run made that the board refused to queue, with the refusal and whether the writer is asked again with it. */
export type RefusedTicket = Readonly<{ key: string; ticket: string; refusal: string; reasked: boolean }>;

/** A filed request whose ticket was read from the tracker. */
export type FiledRead = Readonly<{ key: string; entry: Filed; read: Ticket }>;

/** A filed request, by its key. */
export type KeyedFiled = Readonly<{ key: string; entry: Filed }>;
