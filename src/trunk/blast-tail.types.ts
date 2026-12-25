/** The file reader and the logger that `readBlockingRecord` takes, both optional. */
export type RecordSeams = { read?: (path: string) => string; log?: (line: string) => void; };
