import type { Entry, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import type { Judged } from "../wait-on/wait-verdict.types.ts";
import type { Woke } from "../wait-on/index.types.ts";

/** What wakeWorker reads of a run, its note and its judged wait. */
export type WakeWorkerInput = { entry: Entry; note: WorkingNote; woke: Woke; judged: Judged | null };

/** One wake prompt as sent: the note it was sent for, why, and herdr's refusal of it, or null when herdr took it. */
export type SentWake = Readonly<{ note: WorkingNote; woke: Woke; refusal: string | null }>;
