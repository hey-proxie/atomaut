/** A program's answer: a null status when it could not start, and its output otherwise. */
export type Program = { status: number | null; stdout: string; stderr: string };

/** Runs the GitHub CLI with the command's arguments, and answers what it printed. */
export type ProgramRunner = (commandArguments: string[]) => Program;

/** The account a runner acts as: its config directory, when the host names one (`GH_CONFIG_DIR`). */
export type Account = Readonly<{ GH_CONFIG_DIR?: string }>;

/** A runner that prints its output as a string, and throws on a failure. */
export type ThrowingRunner = (commandArguments: string[]) => string;

/** What a failed call throws: its exit status (null when a signal ended it), its error output, and its message. */
export type CallFailure = { status: number | null; stderr?: string | Buffer; message?: string };

/** A piece of work run while the config directory is set, which the caller restores afterwards. */
export type ConfigDirectoryWork = () => void;
