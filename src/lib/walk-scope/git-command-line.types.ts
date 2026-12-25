/** One of git's own options, its value, and how many words of the command line the two took. */
export type GitOption = { flag: string; value: string; width: number };

/** The git options that lead a command line, and the index of the subcommand after them. */
export type LeadingGitOptions = { options: GitOption[]; end: number };
