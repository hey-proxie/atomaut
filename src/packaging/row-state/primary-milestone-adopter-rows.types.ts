/** A declared dora entry as these tests read it: only the repository it names. */
export type DoraRepository = { repo: string };

/** The work whose standard error is captured: it takes no argument and returns its result. */
export type CapturedWork<T> = () => T;

/** What a captured run returned, beside the text it wrote to standard error. */
export type StderrCapture<T> = { result: T; stderr: string };

/** A declaration as these tests cast it: its dora entries, each naming its repository. */
export type DoraDeclaration = { dora: DoraRepository[] };
