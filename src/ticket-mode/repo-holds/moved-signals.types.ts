import type { BoardSignal } from "../board-signals/store.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What the act of a held run depends on: the ticket already filed elsewhere, the work a move would lose, where the repository went, and the connection that owns it. */
export type ActFacts = Readonly<{ refiled: Entry["refiled"]; work: string | undefined; movedTo: string; owner: string | undefined }>;

/** The items of the queued runs, and those of the last pass. */
export type ListedSignals = Readonly<{ held: readonly BoardSignal[]; last: readonly BoardSignal[] }>;

/** The name of the connection that owns a repository, given where it moved: undefined when none does. */
export type OwnerNameOf = (movedTo: string) => string | undefined;

/** A queue of runs and the holds of their repositories, as a test of the signals builds it. */
export type HeldQueue = { repoHolds: Queue["repoHolds"]; entries: Entry[]; max: number; paused: boolean };
