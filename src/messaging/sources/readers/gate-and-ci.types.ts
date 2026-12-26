/** One annotation a failed CI run carries, as the test reads it. */
export type CiNote = { message: string; };

/** The options of the gate-unit test's `ask`: the completion record it reads. */
export type AskOptions = { recordPath?: string; };
