import type { Clock, TextWriter } from "./index.types.ts";
import type { RunIdentity } from "./run-of-process.types.ts";

/** A wait for a slot: `say` that all are held, `waited`, the milliseconds since it began, or null while nothing has been said, and `taken`, called when the slot is taken, which deletes the record the first `say` wrote (HEY-244). */
export interface WaitReport { say: () => void; waited: () => number | null; taken: () => void }

/** What a wait report is made from: the slots and their folder, where the report is written, the clock, and the label of the waiting run. */
export type WaitReportOptions = { slotDir: string; slots: number; write: TextWriter; reportMs: number; now: Clock; label?: string };

/** What the message of a waiting run says: the slots and their folder, how long it has waited, the time it is said at, and the run that waits. */
export type WaitingMessageInput = { slotDir: string; slots: number; waited: number; now: number; waiter: RunIdentity };

/** What is said of a held slot: its index, the process that holds it, its label and how long ago it was taken. */
export type HeldByInput = { index: number; pid: string; label: string; age: string };
