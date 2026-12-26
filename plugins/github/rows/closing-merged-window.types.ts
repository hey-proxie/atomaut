/** The optional fields of a merged pull request fixture: the branch it merged into, and when it last changed. */
export type MergedPullOptions = { base?: string; updatedAt?: string };

/** The runner a sweep read is handed: it takes the `gh` arguments and answers the text printed. */
export type SinceRunner = (arguments_: string[]) => string;
