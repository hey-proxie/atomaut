/** A line the sweep writes to its log. */
export type Log = (line: string) => void;

/** The words a move's log line says of a base that became something, and its note says why it moved. */
export type MoveWords = Readonly<{ became: string; why: string }>;

/** A move off a base: the pull request, its base, the default branch and the words for what became of the base. */
export type MoveOff = Readonly<{ url: string; base: string; defaultBranch: string } & MoveWords>;
