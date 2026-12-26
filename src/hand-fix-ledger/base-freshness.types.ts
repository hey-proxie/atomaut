/** Runs the code host's `git` with the given arguments and returns its text. */
export type Run = (commandArguments: string[]) => string;

/** What a base check is given: the code host's git runner, the repository, and the base branch. */
export type BaseCheck = { git: Run; repo: string; base: string; };

/** What the reason a base is not live is worked out from: the git runner, the repository, the base, and the local and live commits. */
export type BaseWhy = { git: Run; repo: string; base: string; local: string; live: string; };

/** The remote's URL, or the reason it could not be read. */
export type OriginOrReason = { origin: string; } | { reason: string; };
