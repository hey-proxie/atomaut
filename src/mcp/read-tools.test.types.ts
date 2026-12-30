import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { RunEvent } from "../ticket-mode/queue/run-log.ts";
import type { Routes } from "./board/fake-board.test.support.types.ts";

/** What a test passes to the `call` helper: the tool's arguments and the board's routes, both optional. */
export type CallOptions = Readonly<{ commandArguments?: Record<string, unknown>; routes?: Routes }>;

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
