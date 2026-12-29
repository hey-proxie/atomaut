import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";
import type { Clock, TextWriter } from "./index.types.ts";
import type { RunIdentity } from "./run-of-process.types.ts";

/**
 * A suite's wait to start. `record` writes the record of the wait, `say` says why it waits, at once and then once every report time (`isDue` says when the next is), and records it first. `waited` is the milliseconds
 * since the wait began, or null while nothing has been said, and `taken`, called when the suite has started, deletes the record (HEY-244).
 */
export interface WaitReport { record: () => void; say: (reason: string) => void; isDue: () => boolean; waited: () => number | null; taken: () => void }

/** Takes why a suite waits, in the board's words. */
export type ToldWhy = (reason: string) => void;

/** A new connection to the board. */
export type BoardConnect = () => Promise<JobserverClient>;

/** Reads why a suite waits now, or null when that cannot be read. */
export type ReasonNow = () => Promise<string | null>;

/** What was last said of a wait, and whether the board is being asked again now. */
export type Said = { reason: string | null; isLooking: boolean; isStopped?: boolean };

/** Says why a suite waits: `told` what the board said, and `stop` when the wait is over. */
export type SayingWhy = Readonly<{ told: ToldWhy; stop: () => void }>;

/** What a wait report keeps: when the wait began, when it was last said, and whether its record is written. */
export type ReportState = { began: number; reportedAt: number | null; isRecorded: boolean };

/** What a wait report is made from: the slot folder, where the report is written, the clock, and the label of the waiting run. */
export type WaitReportOptions = { slotDir: string; write: TextWriter; reportMs: number; now: Clock; label?: string };

/** What the message of a waiting run says: the slot folder, why it waits, how long it has waited, the time it is said at, and the run that waits. */
export type WaitingMessageInput = { slotDir: string; reason: string; waited: number; now: number; waiter: RunIdentity };

/** What is said of a held slot: its index, the process that holds it, its label and how long ago it was taken. */
export type HeldByInput = { index: number; pid: string; label: string; age: string };
