/** The process environment as a plugin's host file reader takes it: each name's value, or none when it is not set. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** Whether a refusal is final, so that a retry cannot clear it. */
export type RefusalOptions = Readonly<{ final?: boolean; cause?: unknown }>;
