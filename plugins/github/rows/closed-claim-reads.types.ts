/** The fields of a fixture issue: its labels, and how many comments it has (none when left out). */
export type IssueFixtureOptions = { labels: { name: string }[]; comments?: number };

/** One call the seam received: the arguments of the `gh` call, and the repository it is aimed at, if any. */
export type SeamCall = { args: string[]; aimed: string | undefined };

/** The runner the seam hands the read: it takes the `gh` arguments and answers the text printed. */
export type SeamRunner = (arguments_: string[], repository?: string) => string;

/** The stderr of a refused `gh` call, as the refusal carries it. */
export type RefusedRunError = { stderr?: string };
