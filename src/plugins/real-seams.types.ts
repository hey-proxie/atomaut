/** The failure of an async exec: the error code and signal it was killed with, on top of the Node error. */
export type ExecFailure = NodeJS.ErrnoException & { killed?: boolean; signal?: NodeJS.Signals | null };

/** A check that runs with a stand-in shim of the program under test; it may be awaited. */
export type StandInCheck<Shim> = (shim: Shim) => void | Promise<void>;

/** What an async exec answered: the file it ran and its error, if any, with its output. */
export type ExecAsyncOutcome = { file: string; error: Error | null; stdout: string; stderr: string };
