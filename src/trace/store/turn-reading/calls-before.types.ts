/**
 * The types of `calls-before.ts`.
 */

import type { Rec } from "../../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Previous } from "../../ingest/ingest-state.types.ts";
import type { ToolCall,ToolRead } from "../index.types.ts";
import type { MessageGroup } from "../turn-reading.types.ts";

/** The calls the message before a turn made (`toolCall`) and what their results cost the window (`toolRead`). */
export type CallBefore = { toolRead: ToolRead | null; toolCall: ToolCall | null };

/** Where one thread of a transcript stands: the message before its next one, and the time of its last record. */
export type ThreadState = { prior: Previous | null; lastAt: number; };

/** The two threads of a transcript: the main thread and a subagent's. */
export type Threads = { main: ThreadState; side: ThreadState; };

/** What `callsBeforeOf` reads: the records and messages of a read, where the settled records end, and what the read before left. */
export type CallsBeforeInput = { records: Rec[]; groups: MessageGroup[]; end: number; carried: { main: Previous | null; side: Previous | null; } | null; };

/** The calls each message follows, by message id, and the message before the last one of each thread. */
export type CallsBeforeResult = { byMessage: Map<string, CallBefore>; previous: { main: Previous | null; side: Previous | null; }; };

/** What `readAndAdvance` reads of the records: the records of the read, and the calls each message follows. */
export type ReadAndAdvanceInput = { records: Rec[]; byMessage: Map<string, CallBefore>; };

/** The window a turn was sent, and whether only tool results came between it and the message before it. */
export type TurnWindow = { window: number; clean: boolean; };

/** What `closedThread` reads: the records, the thread, its state, and where the records end. */
export type ClosedThreadInput = { records: Rec[]; thread: "main" | "side"; state: ThreadState; end: number; };

/** A stretch of records, and the side of the transcript it is read on. */
export type RecordRange = { from: number; to: number; side: boolean; };

/** A tool call, which may carry a name. */
export type NamedCall = { name?: string; };

/** A tool call, which may carry the command it ran. */
export type CommandCall = { input?: { command?: unknown; }; };
