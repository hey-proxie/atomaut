/** The part of the host file the board reads: the primary project's name, when it names one. */
export type HostFilePrimary = { primary?: string };

/** The part of a project's declaration file the board reads: the prefix of its units, when it sets one. */
export type DeclaredUnits = { units?: { prefix?: string } };

/** An error as Node gives it, which may carry a `code`. */
export type CodedError = { code?: unknown };
