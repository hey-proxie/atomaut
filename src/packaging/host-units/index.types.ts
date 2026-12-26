/** A `host:check --json` entry that names the unit it is about. */
export type UnitEntry = { unit: string };

/** A `host:check --json` entry that states its one-line problem. */
export type ProblemEntry = { problem: string };

/** A `host:check --json` entry that names its unit and states its problem. */
export type UnitProblemEntry = UnitEntry & ProblemEntry;

/** A stand-in for `git` that a history reader is given: it takes the git arguments and answers with the output. */
export type GitStub = (commandArguments: string[]) => string;

/** The effort level a model is set to in the settings file. */
export type EffortSetting = { effortLevel: string };
