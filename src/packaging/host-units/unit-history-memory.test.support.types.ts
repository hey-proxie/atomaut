/** The units some commit on `HEAD` deleted, and the commit that added each unit on any ref (a ref other than `HEAD`, which is every entry here). */
export type UnitHistory = { deleted?: readonly string[]; added?: Readonly<Record<string, string>> };

/** The stand-in for `git`: given the arguments of one git command, it answers with that command's output. */
export type StandInGit = (commandArguments: string[]) => string;
