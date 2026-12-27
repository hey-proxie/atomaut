/** A row's pull requests with their failing checks named, for the reads that need the red ones. */
export type WithRedChecks<T> = (T & { failingChecks: string[] })[];
