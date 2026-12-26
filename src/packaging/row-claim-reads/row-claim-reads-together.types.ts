/** What the fake `gh` answers: the row's body and labels, and the words that make a call fail. */
export type RowFakeOptions = { body?: string, labels?: { name: string }[], refuse?: string[] };

/** What a failed child process leaves behind: its exit status, its stdout and its stderr. */
export type FailedChild = { status?: number; stdout?: string; stderr?: string };

/** Puts stderr back as it was, once a test has captured it. */
export type StderrRestore = () => void;
