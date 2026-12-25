/** Runs `gh` with the arguments given and answers its text, or throws when it fails. */
export type Gh = (arguments_: string[]) => string;

/** Runs `gh` with the arguments given and answers its text, or rejects when it fails. */
export type AsyncGh = (arguments_: string[]) => Promise<string>;

/** The implementation a test reads a pull request feedback function from. */
export type PullFeedbackHolder = { readPullFeedback: unknown };
