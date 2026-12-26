/** A declared dora entry as these tests read it: only the repository it names. */
export type DoraRepository = { repo: string };

/** The work whose standard error is captured: it takes no argument and returns its result. */
export type CapturedWork<T> = () => T;

/** What a captured run returned, beside the text it wrote to standard error. */
export type StderrCapture<T> = { result: T; stderr: string };

/** The settings of one open row in a clock test: its number, its Region, and the labels and creation time it carries. */
export type OpenRowOptions = { number: number; region: string; labels?: string[]; createdAt?: string };

/** The detail sentence a milestone clock reading carries. */
export type ClockDetail = { detail: string };

/** A declaration as these tests cast it: its dora entries, each naming its repository. */
export type DoraDeclaration = { dora: DoraRepository[] };
