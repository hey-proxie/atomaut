/** One `install` run: the directory it runs in and the arguments it is given. */
export type InstallRun = { cwd: string; args: string[] };

/** A body run with a shim first on `PATH`, and what it returns. */
export type ShimBody<T> = () => T;

/** The `PATH` and `npm_execpath` as they were before a shim was put first. */
export type SavedPath = { PATH: string | undefined; npm_execpath: string | undefined };
