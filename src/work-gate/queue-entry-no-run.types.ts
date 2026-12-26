import type { withMachineryFlag } from "../org-health.ts";
import type { CanaryState } from "../org-health/fleet-build-readings.ts";
import type { QueueNoRunFact } from "../org-health/claim-and-tick-readings.types.ts";
import type { QueueEntry } from "../ticket-port/queue-entry-reads.ts";
import type { ArmingPort } from "./vocabulary.ts";
import type { GhRun, LineSink } from "./index.types.ts";

/** One re-queue: the group it was for, when, and what it came to (`requeued`, `attempted` before the act's result is known, or why it failed). */
export type Requeue = { sha: string; at: number; outcome: string };

/** What the gate remembers between ticks: when each entry was first seen with no run, each pull request it re-queued, and the re-queues per UTC day.
 * The re-queues are counted here, not in the failure ledger: `class-repeat` reads that ledger over all time, so two pull requests would file a class row for the measurement itself. */
export type NoRunMemory = { suspect: Record<string, number>; requeued: Record<string, Requeue>; days: Record<string, number> };

/** What one tick reads with: the scope, the runner, the flag state, the state directory, the time, the log, and the pull requests read. */
export type NoRunContext = {
  scope: string; run: GhRun; state: CanaryState; stateDir: string; now: number; log: LineSink;
  portFor?: (scope: string) => ArmingPort; prs?: readonly any[];
};

/** An entry named by the detector, with how long it has stood. */
export type NoRunFinding = { entry: QueueEntry; minutes: number };

/** What one tick read of the queue: its entries, and the count of runs by head sha. */
export type Reads = { entries: QueueEntry[]; runs: Map<string, number | null> };

/** One tick's reads with the memory it started from. */
export type TickRead = { reads: Reads; memory: NoRunMemory };

/** The state one tick works in: its reads, the memory it writes, the port, the findings it acts on, and what it did. */
export type NoRunTick = {
  context: NoRunContext; path: string; reads: Reads; day: string; next: NoRunMemory; port: ArmingPort;
  order: NoRunFinding[]; repeats: QueueNoRunFact["repeats"]; requeued: number[];
};

/** What one tick read and did, for the two readings. */
export type NoRunOutcome = { fact: QueueNoRunFact; head: { pull: number | null; minutes: number; state: string; runs: number | null } | null; requeued: number[] };

/** The inputs of the memory after a tick: the memory it started from, the entries stalled this tick, and the time. */
export type MemoryAfterTickInput = { memory: NoRunMemory; stalled: NoRunFinding[]; now: number };

/** The inputs of the run-count reading: the queue's entries, the runs by head sha, and the time. */
export type EntriesWithoutRunInput = { entries: readonly QueueEntry[]; runs: ReadonlyMap<string, number | null>; now: number; };

/** The entries the run-count reading names, and the entries it could not read. */
export type WithoutRunResult = { stalled: NoRunFinding[]; unread: QueueEntry[] };

/** The inputs of one entry's run-count classification. */
export type ClassifyByRunCountInput = { entry: QueueEntry; minutes: number; runs: ReadonlyMap<string, number | null>; stalled: NoRunFinding[]; unread: QueueEntry[] };

/** The inputs of one entry's head sha when its runs are asked for. */
export type ShaCountInput = { entry: QueueEntry; head: QueueEntry | null; runs: ReadonlyMap<string, number | null>; now: number };

/** A stored memory object as read from its file: the three records, or `null` when the value is not an object. */
export type MemoryRecord = Record<string, any> | null;

/** The options of one test entry: its age, state, place in the queue, and head commit. */
export type EntryOptions = { age?: number; state?: string; position?: number; sha?: string | null };

/** The fake code host's queue for one test: its entries, runs, dequeue and queue-read behaviour, and the dequeue hook. */
export type QueueOptions = {
  entries: () => QueueEntry[]; runs?: Record<string, number | "throw">; dequeue?: "ok" | "error" | "errors-in-body"; queueRead?: "ok" | "throw"; onDequeue?: () => void;
};

/** What a test's fake host recorded: the entry reads and run reads asked, the dequeued pull requests, the re-arms and the comments. */
export type QueueCalls = { readonly entries: number; readonly runs: string[]; readonly dequeued: string[]; armed: string[]; comments: { id: number; text: string }[] };

/** The time and machinery state of one gate tick in a test. */
export type TickOptions = { now: number; state?: ReturnType<typeof withMachineryFlag> };

/** Anything with the subject of an order. */
export type OrderSubject = { subject: string };
