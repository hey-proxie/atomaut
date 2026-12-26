/** What a refused command left behind: whether it threw, and its exit status and error text when it did. */
export type CommandFailure = { threw: boolean; status?: number; stderr?: string };

/** The fields a command error carries: its exit status and its error text. */
export type CommandError = { status?: number, stderr?: string };

/** Runs one command and throws when it fails. */
export type CommandRun = () => void;
