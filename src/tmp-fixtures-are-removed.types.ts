/** What one run of the test files left in the temporary directory it was given, with its exit status and output. */
export type FixtureRun = { left: string[]; status: number | null; output: string; };
