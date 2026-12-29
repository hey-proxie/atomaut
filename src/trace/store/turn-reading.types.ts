import type { Rec } from "../../ticket-mode/outcomes/jsonl-records.types.ts";
import type { Previous } from "../ingest/ingest-state.types.ts";
import type { ToolCall, ToolRead } from "./index.types.ts";
import type { MessageRecord } from "./transcript-record.types.ts";

/** One API message of a transcript: its id, the positions of its first and last records, and the record that holds it. */
export type MessageGroup = { id: string; first: number; last: number; record: MessageRecord };

/** The wake a turn at a given time belongs to, and the subjects its record names. */
export type Owner = (at: number) => { id: string | null; row: number | null; pr: number | null; repo: string | null; rows?: number[]; prs?: number[]; cause: string | null; causeKey: string | null };

/** The several subjects a wake's key named, when it named several. */
export type ListedSubjects = { rows?: number[]; prs?: number[]; };

/** What `turnsOf` reads: the records of the read and what the turns need of them. */
export type TurnsReadInput = { records: Rec[]; groups: MessageGroup[]; session: string; transcript: string; owner: Owner; priorAt: number | null; sinceCall: Rec[]; rowRepository: string; before: Map<string, CallBefore>; };

/** What one turn needs of its read, as `turnOf` takes it. */
export type TurnRead = { records: Rec[]; timeBefore: (number | null)[]; timeline: Rec[]; assistantAt: (number | null)[]; sinceCall: Rec[]; before: Map<string, CallBefore>; owner: Owner; session: string; transcript: string; rowRepository: string; };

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

/** Where one API message sits in the records: its id, and the positions of its first and last blocks. */
export type MessagePosition = { id: string; first: number; last: number; };

/** A stretch of records, and the side of the transcript it is read on. */
export type RecordRange = { from: number; to: number; side: boolean; };

/** The effort a turn ran at, when the record carried one. */
export type EffortField = { effort?: string };

/** A write a `gh` command made to a row or a pull request: the noun it names, and its number. */
export type GhWrite = { noun: string; number: number; };

/** The rows and pull requests a turn wrote to, when it wrote to any. */
export type TouchedSubjects = { touchedRows?: number[]; touchedPrs?: number[]; };

/** A content block, which may carry a type. */
export type TypedBlock = { type?: string; };

/** A tool call, which may carry a name. */
export type NamedCall = { name?: string; };

/** A tool call, which may carry the command it ran. */
export type CommandCall = { input?: { command?: unknown; }; };
