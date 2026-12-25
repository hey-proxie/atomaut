/** What a captured call is: the call itself, run once, with the answer it gives. */
export type SaidRun = () => unknown;

/** What a captured call gave: its answer, and the lines it wrote to standard error. */
export type SaidResult = { lines: string[]; answer: unknown; };
