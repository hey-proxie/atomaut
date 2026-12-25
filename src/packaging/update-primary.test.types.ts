/** One question put to the changed-paths helper: the commit range and the pathspec it is asked within. */
export type ChangedQuestion = { range: string[]; pathspec: string[] };

/** The answer to each npm argv the move runs; it may throw to make the install fail. */
export type NpmAnswer = (arguments_: string[]) => void;
