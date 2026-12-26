import type { BoardClient } from "./board/board-client.types.ts";
import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { RunEvent } from "../ticket-mode/queue/run-log.ts";
import type { QueueRead } from "./board/board-reads.types.ts";
import type { ToolAnswer } from "./protocol.types.ts";
import type { Arguments } from "./tool-arguments.types.ts";

/** What the read tools need: the board, and the clock their "ago" and "since" are read against. */
export type ReadDependencies = Readonly<{ board: BoardClient; now: () => number }>;

/** Which finished runs a `board_status` detail lists: none, or one page of them. */
export type FinishedAsk = Readonly<{ finished: boolean; page: number }>;

/** The read a `readTool` answers with: the dependencies, and the arguments of the call. */
export type ReadRun = (dependencies: ReadDependencies, commandArguments: Arguments) => Promise<ToolAnswer>;

/** A read that may have failed: its value, or null with why it failed. */
export type Settled<T> = Readonly<{ value: T | null; failure: string | null }>;

/** The step of a removed run's merged steps, as the run log gives them. */
export type StepLike = { step?: unknown };

/** The filters `search_tickets` narrows its found tickets by. */
export type TicketFilters = Readonly<{ state?: string; project?: string; assignee?: string }>;

/** The queue as `board_status`'s detail lists it, with what `finishedRuns` says of the finished ones. */
export type QueueDetail = Readonly<{ queue: QueueRead; finishedRuns: Readonly<Record<string, unknown>> }>;

/** An idle fill as a board's queue sends it: whether it is on, the count of the day, and the cap. */
export type IdleFillView = Readonly<{ on: boolean; count: number; cap: number }>;

/** A map of what a detailed answer dropped: how many, how to read them, and the keys when they are named. */
export type Omitted = Readonly<Record<string, Readonly<{ dropped: number; get: string; keys?: readonly string[] }>>>;

/** A detailed `board_status` or `needs_attention` answer, with the queue's entries and what was dropped. */
export type QueueWithOmitted = Readonly<{ queue: { entries: ViewEntry[] }; omitted: Omitted }>;

/** A detailed `board_status` answer with the finished runs counted. */
export type QueueWithFinishedRuns = Readonly<{ queue: { entries: ViewEntry[] }; finishedRuns: unknown }>;

/** The entries of a detailed `board_status` answer. */
export type QueueOnly = Readonly<{ queue: { entries: ViewEntry[] } }>;

/** A detailed `run_log` answer with the events it dropped. */
export type RunLogWithOmitted = Readonly<{ items: RunEvent[]; omitted: Omitted }>;

/** The events of a detailed `run_log` answer. */
export type RunLogItems = Readonly<{ items: RunEvent[] }>;

/** The held filings of one group, as a test describes it: why it is held, and the runs that found it. */
export type HeldGroupSpec = Readonly<{ why: string; runs: readonly string[] }>;

/** A detailed `needs_attention` answer: the counts of each lane, and the items with their lanes. */
export type NeedsAttentionDetail = Readonly<{ counts: Readonly<Record<string, number>>; items: { lane: string }[] }>;

/** The items of a detailed `needs_attention` answer, each with its lane and kind. */
export type LanedKindItems = Readonly<{ items: { lane: string; kind: string }[] }>;
