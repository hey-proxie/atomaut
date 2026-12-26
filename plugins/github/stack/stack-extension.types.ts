/** Anything that may carry the workers of the stack extension. */
export type WorkersCarrying = { workers?: unknown };

/** The version of the stack extension that the listing or the install names. */
export type ExtensionVersion = { version: string };

/** A program's answer: a null status when it could not start, and its output otherwise. */
export type Program = { status: number | null; stdout: string; stderr: string };

/** Runs the GitHub CLI with `args`, and answers what it printed. */
export type ProgramRunner = (arguments_: string[]) => Program;

/** {@link ProgramRunner} without holding the process still. */
export type AsyncProgramRunner = (arguments_: string[]) => Promise<Program>;

/** The account a runner acts as: its config directory, when the host names one (`GH_CONFIG_DIR`). */
export type Account = Readonly<{ GH_CONFIG_DIR?: string }>;

/** What the stack extension says about itself on one account. */
export type StackExtension = Readonly<{ state: "present"; version: string }> | Readonly<{ state: "installed"; version: string }> | Readonly<{ state: "failed"; reason: string }>;

/** GitHub's answer to whether stacked pull requests are available to a repository: enabled (an empty or full list), refused (its 404), or not read, with why. */
export type StacksReading = Readonly<{ kind: "enabled" }> | Readonly<{ kind: "refused" }> | Readonly<{ kind: "unknown"; reason: string }>;
