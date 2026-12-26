/** What a test's waiting run starts with: the transcript lines on disk, and what else its note holds. */
export type WaitingRunOptions = Readonly<{ transcript?: readonly string[]; note?: Readonly<Record<string, unknown>> }>;
