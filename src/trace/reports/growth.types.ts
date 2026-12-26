import type { Rec } from "../store.ts";

/** One assistant message of a transcript, with its usage and the tools and commands its blocks ran. */
export type Message = { id: string; first: number; last: number; thread: "main" | "side"; tools: string[]; commands: string[]; cacheRead: number; at: number; };

/** One request of a transcript, with its growth in tokens, the reason it has none, and the tool that wrote the tokens. */
export type Request = { session: string; thread: "main" | "side"; id: string; at: number; cacheRead: number; growth: number | null; reason: string | null; tool: string | null; calls: string[]; commands: string[]; };

/** The content block of a transcript record, as far as the growth reading looks at it. */
export type ContentBlock = { type?: string; name?: string; input?: { command?: unknown; }; };

/** What the reading keeps of a thread between two of its requests: the request before, and what wrote its tokens. */
export type ThreadState = { prior: Message; writer: string; writerCalls: string[]; writerCommands: string[]; priorShrank: boolean; };

/** The state of each of the two threads, `null` before a thread's first request. */
export type ThreadStates = { main: ThreadState | null; side: ThreadState | null; };

/** The window and the seats `growth` reads. */
export type Query = { from: number; to: number; root: string; sessions: string; };

/** The requests read from the transcripts, and how many transcripts they came from. */
export type GrowthRead = { requests: Request[]; transcripts: number; };

/** The window a transcript's requests are kept from, and the seats they must belong to. */
export type WindowRead = { from: number; to: number; wanted: RegExp; };

/** One request's growth and the reason it has none, if it has none. */
export type Growth = { growth: number | null; reason: string | null; };

/** The input of one step through a thread: the records, the session, the thread's state and this request. */
export type StepInput = { records: Rec[]; session: string; state: ThreadState | null; message: Message; };

/** A request and the thread state that follows it. */
export type StepResult = { request: Request; next: ThreadState; };

/** The request before a message and the message, which decide what wrote the tokens. */
export type WriterInput = { prior: Message; message: Message; };

/** Who wrote the tokens a request first wrote: a tool and its calls, or a prompt. */
export type Writer = { writer: string; writerCalls: string[]; writerCommands: string[]; };

/** The two ends of a span of records, and whether the span is a subagent's thread. */
export type ThreadSpan = { from: number; to: number; side: boolean; };

/** A transcript record with the time it was written and its place in the file. */
export type PositionedRecord = Pick<Rec, "record" | "at"> & { position: number; };

/** A count of requests and the growth tokens they account for. */
export type Tally = { requests: number; tokens: number; };

/** The name each request is keyed by in a table. */
export type RequestKey = (request: Request) => string;

/** The inputs of the growth report's heading: the window, the transcripts read and the seats matched. */
export type GrowthReading = { from: number; to: number; root: string; sessions: string; transcripts: number; byCommand?: true; };

/** The fields of a fixture result record: whether it belongs to a subagent's thread. */
export type ResultSpec = { sidechain?: boolean };

/** The fields a fixture API message is built from. */
export type MessageSpec = { id: string; read: number; tools: string[]; blocks?: number; };

/** The fields a fixture step is built from, each optional. */
export type StepSpec = { id?: any; read?: any; tools?: any; sidechain?: any; commands?: any; output?: any; blocks?: any; };

/** A fixture record that marks a window: a compaction, a boundary or a clear, or a plain text line. */
export type Marker = string | { type: string; timestamp: string; isCompactSummary: boolean; message: { role: string; content: string; }; } | { type: string; timestamp: string; isMeta: boolean; message: { role: string; content: string; }; } | { type: string; subtype: string; timestamp: string; };
