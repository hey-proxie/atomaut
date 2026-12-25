/** Runs `gh` with the arguments given and answers its text, or throws when it fails. */
export type Gh = (arguments_: string[]) => string;

/** Runs `gh` with the arguments given and answers its text, or rejects when it fails. */
export type AsyncGh = (arguments_: string[]) => Promise<string>;

/** The implementation a test reads a pull request feedback function from. */
export type PullFeedbackHolder = { readPullFeedback: unknown };

/** The owner, repository and number of a pull request, as its address names them. */
export type PullAddressParts = { owner: string; repo: string; number: number };

/** What the board reads off a failed `gh` call: the text GitHub printed on stderr and on stdout. */
export type FailedCall = { stderr?: unknown; stdout?: unknown };
