/** One call a batch makes: its arguments, and the repository it is aimed at, when there is one. */
export type RepositoryCall = { args: string[]; repo: string | undefined };
/** Runs a command, aimed at a repository when one is given, and returns its output. */
export type RepositoryRunner = (commandArguments: string[], repository?: string) => string;
