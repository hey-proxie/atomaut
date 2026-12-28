/** A run of the runner test: how its scope ended, whether the watch finds the host crowded, and its job. */
export type KilledRun = Readonly<{ result: string; isCrowded?: boolean; job?: number }>;
