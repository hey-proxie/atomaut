import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Reached } from "../../pool-settle/pool-settled-fixture.types.ts";
import type { QueueAfter } from "../../queue/queue-after-writing.types.ts";
import type { WriterForm } from "../../queue/queue-entries-and-outcomes.ts";
import type { PoolDependencies } from "../pool-seams.types.ts";

/** A new-ticket request the writer tests make, with the fields a test may change over the defaults. */
export type WriterRequest = {
  id: string; request: string; mode: "quick" | "grill"; placement: "auto" | "manual"; form: WriterForm; team?: string; model?: string; effort?: string; ticket?: string; startedFrom?: string;
  queueAfter?: QueueAfter;
};

/** The options of a writing run: its tickets, its tracker, its clock and the board's callback that queues them. */
export type WritingGiven = { tickets?: Record<string, unknown>; tracker?: TicketSource; now?: () => number; queueWritten?: PoolDependencies["queueWritten"] };

/** How a run's agent ends: the record it files, the outcome it writes, and the state it goes to. */
export type FilesThenEnds = { record: string; outcome: Record<string, unknown>; end: string; heldAt?: Reached };

/** The options of `endWith`: the run's folder, the herdr name of its worker, and the outcome the worker writes. */
export type EndWithGiven = { dir: string; name: string; outcome: Record<string, unknown> };

/** The options of a draft pool: whether its run's transcript is written. */
export type DraftOptions = { transcript?: boolean };
