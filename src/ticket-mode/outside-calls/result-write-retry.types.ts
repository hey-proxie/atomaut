/** Where a run's result write stands after a failure worth trying again. */
export type WriteRetry = Readonly<{ failures: number; firstAt: number; nextAt: number }>;
