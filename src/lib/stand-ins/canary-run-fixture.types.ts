/** Where a canary is written and run, and the environment it is run with. */
export type CanaryShell = Readonly<{ dir: string; env: NodeJS.ProcessEnv }>;

/** What a child run gave: its exit status (null when it was killed), and its output. */
export type ChildRun = { status: number | null; output: string };

/** The `globalSetup` and `setupFiles` of a runner's config, as the paths it names. */
export type RunnerEntries = { globalSetup?: string[]; setupFiles?: string[] };
