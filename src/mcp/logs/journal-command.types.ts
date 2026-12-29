/** What the command says on stdout and the code it exits with: 0 for a covered window, 3 for one with a gap. */
export type JournalAnswer = Readonly<{ text: string; code: 0 | 3 }>;

/** What the command says on stderr of a failure, and the code it exits with: 1 for an argument it does not take, 3 when it cannot answer. */
export type JournalFailure = Readonly<{ said: string; code: 1 | 3 }>;

/** The query the arguments name, and whether `--json` asks for the record. */
export type JournalCommandAsk = Readonly<{ query: URLSearchParams; json: boolean }>;

/** The arguments a query is made of. */
export type JournalArguments = Readonly<{ host: string; match: string; sinceMs: number; untilMs: number | undefined; unit: string | undefined }>;
