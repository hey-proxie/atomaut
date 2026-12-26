/** The fixture a repository is built from: which `package.json` and lockfile it has. */
export type Fixture = "with-cli" | "without-cli" | "no-lockfile" | "lockfile-disagrees";

/** A path `touched` is asked about, with the repository a branch for it is checked out in. */
export type TouchedCase = { path: string; dir: string };

/** One repository holding a branch per path, and how to point `HEAD` at one of them. */
export type BranchesOfOneBase = { dir: string; on: (index: number) => string };

/** The options of one run of a workflow step: the commands to fake, which log their call and exit 0. */
export type StepRunOptions = { fake?: string[] };

/** The folder of a run's recorders, and the log file their commands write to. */
export type ShimPaths = { dir: string; log: string };
