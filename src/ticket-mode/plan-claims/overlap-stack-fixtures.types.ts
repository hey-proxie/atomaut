/** The options of a finished run in the stacking tests: the files its pull request changes, and the fields that replace the defaults. */
export type FinishedOptions = Readonly<{ files: readonly string[]; over?: Record<string, unknown> }>;
