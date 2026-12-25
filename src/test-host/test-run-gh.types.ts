/** What `layRunGh` laid: the guard's directory, and what removes it. */
export interface LaidGuard { directory: string; remove: () => void }

/** One test file's calls to `gh`, read from the ledger: how many were refused and passed on, and the distinct shapes of its calls. */
export interface FileCalls { file: string; refused: number; passed: number; shapes: string[] }

/** A directory holding a `gh` that records what it is asked, and the calls it recorded so far. */
export type RecordingGh = { directory: string; calls: () => string[] };

/** What the setup's teardown does: prints the run's summary and removes the guard. */
export type Teardown = () => void;

/** Removes a laid guard and its directory. */
export type RemoveGuard = () => void;

/** Writes the shim, the ledger and the empty config directory of a guard. */
export type LayFiles = () => void;

/** The body of a test run with a laid guard: the environment it runs in, and the guard. */
export type GuardBody = (environment: NodeJS.ProcessEnv, guard: LaidGuard) => void;
