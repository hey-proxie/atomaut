/** What a declaration reader threw: the error, which is a refusal, or null when the declaration was accepted. */
export type ThrownByReader = { error: unknown };

/** A project directory a fixture test writes: its path, and the host file that names it the primary project. */
export type FixtureProject = { directory: string; hostPath: string };

/** A file the carrier scan reads: its full path, and its name. */
export type CarrierCandidate = { path: string; name: string };

/** The work a fixture test does with its project directory, which returns the work's result. */
export type FixtureRun<T> = (project: FixtureProject) => T;
