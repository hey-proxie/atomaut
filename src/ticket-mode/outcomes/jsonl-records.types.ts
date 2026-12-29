/** One transcript line read as a record: its JSON, where it starts, its line number and when it was stamped. */
export type Rec = { start: number; index: number; at: number; record: any };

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
export type ParsedLine = Readonly<{ record: any }> | Readonly<{ why: string }>;
