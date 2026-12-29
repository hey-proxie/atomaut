/** One transcript line read as a record: its JSON, where it starts, its line number and when it was stamped. */
export type Rec = { start: number; index: number; at: number; record: TranscriptRecord };

/** One message's usage as a Claude transcript counts it. */
export type TranscriptUsage = {
  input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
};

/** The usage of one model request as a Codex usage record counts it. */
export type CodexUsage = { input_tokens?: number; cached_input_tokens?: number; output_tokens?: number };

/** One block of a Claude message's content: a tool it called has a name and an input. */
export type ContentBlock = { type?: string; name?: string; input?: { command?: unknown; file_path?: unknown; notebook_path?: unknown } };

/** The message of a Claude record. `content` is its text or its blocks. */
export type TranscriptMessage = { id?: string; model?: string; role?: string; content?: string | ContentBlock[]; usage?: TranscriptUsage };

/** What a Codex record carries: its session's directory, a turn's model, a request's usage or what was sent to the model. */
export type CodexPayload = { cwd?: string; model?: unknown; type?: string; role?: string; response_id?: string; usage?: CodexUsage };

/** One line of a Claude or Codex session file, as far as its readers name it. Nothing is checked, so every field may be left out. */
export type TranscriptRecord = {
  type?: string; subtype?: string; timestamp?: string; payload?: CodexPayload; message?: TranscriptMessage;
  isSidechain?: boolean; isCompactSummary?: boolean; isMeta?: boolean; perTurnEffort?: unknown; effort?: unknown;
};

/** The records and the unreadable lines of a transcript, with where the readable text ends and any unfinished last line begins. */
export type RecordsRead = { records: Rec[]; unreadable: number[]; end: number; tail: number | null; };

/** A line that is not JSON: its number from 1, the time of the nearest stamped record before it (`NaN` when there is none), its own `type` when the cut text still shows it, and why it could not be parsed. */
export type SkippedLine = Readonly<{ line: number; at: number; type: string | null; why: string }>;

/** What scanning a transcript's lines gave: what {@link RecordsRead} says of them, each line that was skipped and how many lines are not blank. */
export type ScannedLines = Omit<RecordsRead, "records"> & { skipped: SkippedLine[]; lines: number };

/** A transcript line with where it starts: its byte offset and its line number from 0. */
export type PlacedLine = Readonly<{ line: string; start: number; index: number }>;

/** Takes each record of a scan. */
export type RecordTaker = (record: Rec) => void;

/** One line parsed: its JSON, or why it is not JSON. */
export type ParsedLine = Readonly<{ record: TranscriptRecord }> | Readonly<{ why: string }>;
