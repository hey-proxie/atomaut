/** A throwaway git repository the stale-rule tests commit into, with its root and a commit that returns the new sha. */
export type SyntheticRepository = { root: string; commit: (path: string, text: string) => string };

/** Runs one git command in a repository and returns its trimmed output. */
export type GitRunner = (commandArguments: string[]) => string;

/** The options of one commit into a throwaway repository: its root, its runner, and the file it writes. */
export type CommitFileOptions = { root: string; git: GitRunner; path: string; text: string };

/** The steps a stale-rule test runs before its removal. */
export type TestSteps = () => void;
