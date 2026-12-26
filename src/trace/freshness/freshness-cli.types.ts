/** A source the ingest reads that a test makes unreadable: its name as the report prints it, and where it is, given the scratch home's directory. */
export type UnreadableSource = { source: string; path: (directory: string) => string };
