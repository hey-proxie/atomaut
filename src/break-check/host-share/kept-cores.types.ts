/** How the board is asked to leave the lease of the process `pid`, of the `budget run` of `environment`, its cores. */
export type AskKept = (environment: NodeJS.ProcessEnv, pid: number) => Promise<number | null>;
