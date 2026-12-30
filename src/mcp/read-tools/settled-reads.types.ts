/** A read that may have failed: its value, or null with why it failed. */
export type Settled<T> = Readonly<{ value: T | null; failure: string | null }>;
