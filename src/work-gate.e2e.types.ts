/** What one call of the wrapper printed and exited with. */
export type CallResult = Readonly<{ status: number | null; stdout: string; stderr: string }>;

/** One check of the read of a resource that is not there: its name, and what it asserts of the call and of what was stored. */
export type MissingReadCheck = Readonly<{ name: string; check: (missing: CallResult, stored: number) => void }>;
