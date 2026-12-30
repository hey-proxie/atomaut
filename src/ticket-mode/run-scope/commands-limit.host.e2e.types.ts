/** Whether what a test on a real host waits for has happened. */
export type IsSeen = () => boolean;

/** Where a command of the test ran and how it ended. */
export type BareRun = Readonly<{ status: number | null; ranIn: string; said: string }>;
