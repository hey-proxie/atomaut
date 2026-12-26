/** The verdict of each test, by key: true when it is green. */
export type Verdicts = ReadonlyMap<string, boolean>;

/** What a `node --test` child printed: its TAP text, when it has any. */
export type ChildOutput = { stdout?: string };

/** One TAP line and the tables it is recorded into: the file's basename, the line, the verdicts and the repeats seen so far. */
export type TapLineRecord = { file: string; line: string; verdicts: Map<string, boolean>; seen: Map<string, number> };
