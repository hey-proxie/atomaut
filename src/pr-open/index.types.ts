/** Runs one command (git or `gh`) with its arguments and answers its standard output. */
export type CommandRead = (commandArguments: string[]) => string;

/** Runs one `gh` command with its arguments, and throws when it fails. */
export type GhRun = (commandArguments: string[]) => void;

/** Prints one line of refusal or report. */
export type ErrorLine = (line: string) => void;
