/** What a unit's start arguments are read at: the time, and the environment the caller's shell gives. */
export type UnitArgumentsOptions = Readonly<{ now: number; env: NodeJS.ProcessEnv }>;
