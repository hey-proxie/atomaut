/** A project root and the home it is run from, both as folders. */
export type Site = Readonly<{ home: string; root: string }>;

/** What one run of the listener ended with: its exit code and what it said. */
export type Result = Readonly<{ code: number; said: string }>;
