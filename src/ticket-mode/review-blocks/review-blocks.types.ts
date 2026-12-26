/** The work the board runs while the log of its standard error is read. */
export type BoardWork = () => Promise<unknown>;

/** Takes the standard error's writes back to where they were. */
export type StderrRestore = () => void;
