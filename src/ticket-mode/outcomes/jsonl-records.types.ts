/** One transcript line read as a record: its JSON, where it starts, its line number and when it was stamped. */
export type Rec = { start: number; index: number; at: number; record: any };

/** The records and the unreadable lines of a transcript, with where the readable text ends and any unfinished last line begins. */
export type RecordsRead = { records: Rec[]; unreadable: number[]; end: number; tail: number | null; };

/** Where a transcript line starts: its byte offset and its line number. */
export type RecordPosition = { start: number; index: number; };

/** The lists a line is put into: its records and the start of each unreadable line. */
export type RecordSinks = { records: Rec[]; unreadable: number[]; };
