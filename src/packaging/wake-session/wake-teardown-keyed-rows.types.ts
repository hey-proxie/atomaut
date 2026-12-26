/** The dependencies of one read of the rows: the repository it is for, and the command runner. */
export type ReadDependencies = { repo?: string; run?: (commandArguments: string[]) => string };

/** One read of the rows the test made: the session, the row it excludes, and the dependencies it was given. */
export type ReadRequest = { session: string; exclude: number; deps: ReadDependencies };

/** One teardown cycle of a role: whether it came out clean. */
export type CycleRecord = { role: string; clean: boolean };
