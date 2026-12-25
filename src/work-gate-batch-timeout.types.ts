/** The code the body of a stubbed `gh` run is given: the environment that puts the stub first on PATH. */
export type StubBody<T> = (environment: NodeJS.ProcessEnv) => T;
/** A call the batch cut or refused: its error code, when it has one. */
export type RefusedCall = { code?: string };
/** Runs one call of a read, given its words, and returns what it printed. */
export type WordRunner = (commandArguments: string[]) => string;
