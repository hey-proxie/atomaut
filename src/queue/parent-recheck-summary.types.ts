/** What a test log says: whether it failed or its verdict is unknown, the lines that did not pass, how many failed, and why it is unknown. */
export type TestLogSummary = { verdict: "fail" | "unknown"; notOkLines: string[]; failCount: number | null; reason: string | null; };
