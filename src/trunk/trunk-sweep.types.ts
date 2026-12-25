/** Where the sweep says what it did and what it could not: the process's own stdout and stderr, and a test's lines. */
export type SweepSay = { out: (line: string) => void; err: (line: string) => void };

/** Main's tip: its commit and the number of check runs it carries, or the reason the read failed. */
export type MainTip = { sha: string; count: number } | { failure: string };
