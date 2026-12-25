/**
 * The shapes the wait sources read and return: the evidence of an approved draft, a merge-queue stretch, and the close of a label.
 */
import type { TraceEvent } from "../store.ts";
import type { Context, Pull } from "./index.types.ts";

/** What the evidence of an approved draft reads: the approval, the orders about it, and the sessions and turns in the gap. */
export type ApprovalEvidenceInput = { approval: TraceEvent; orders: TraceEvent[]; sessions: string[]; turns: TraceEvent[]; };

/** One merge-queue entry: its context and pull request, its place in the queue, and the events that end it. */
export type QueueStretchInput = { context: Context; pull: Pull; add: TraceEvent; index: number; exit: TraceEvent | undefined; next: TraceEvent | undefined; };

/** What is called when a label is taken off: the label put on, and the time it came off. */
export type CloseLabel = (put: TraceEvent, to: number) => void;
