/** How the board is asked to leave the lease of the process `pid`, of the `budget run` of `environment`, its cores. */
export type AskKept = (environment: NodeJS.ProcessEnv, pid: number) => Promise<number | null>;

/** The environment the faults are tried in, and how many runs at once. */
export type KeptShare = Readonly<{ environment: NodeJS.ProcessEnv; jobs: number }>;
