/** A reader of a file's text, shaped like `readFileSync` for the two reads this detector makes. */
export type TextFileReader = (path: string, enc: "utf8") => string;

/** One registered reviewer instance: when `wake.ts` started it, in epoch milliseconds. */
export type ReviewerInstance = { spawnedAt: number; };

/** The reviewer instances `wake.ts` started, by session name. */
export type ReviewerRegistry = Record<string, ReviewerInstance>;
