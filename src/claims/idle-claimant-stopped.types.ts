/** One order the stopped-holder pass gives: a nudge or a release to one session about one claimed row. */
/** A body a test runs and whose value the test reads. */
export type Body<T> = () => T;
/** The body a test runs inside a fresh state directory. */
export type DirectoryBody<T> = (directory: string) => T;
