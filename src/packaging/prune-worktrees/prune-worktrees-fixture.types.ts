/** A claim read that was not refused: what the fixtures answer when no row is held. */
export type UnrefusedClaim = { refused: false };

/** A primary with no `origin/main`, and its linked worktree. */
export type UnknownStatusFixture = { root: string, wt: string };

/** A file to write into a tree and commit: its name and its text. */
export type CommittedFile = { file: string; content: string; };

/** A row the fake code host holds: its state, when it is not OPEN, and its labels. */
export type SeededRow = { state?: string; labels: string[] };

/** The request a row read is given: the number of the row. */
export type RowReadRequest = { number: number };

/** A row read on the fake code host, which the fixture wraps to record each number asked. */
export type RowRead = (request: RowReadRequest) => unknown;

/** The body of a test, which may throw. */
export type TestBody = () => void;
