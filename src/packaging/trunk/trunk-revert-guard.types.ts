/** A merge of `p1` and `p2` that deletes `deleted`, of which a non-merge commit on the branch touches `touched`; `failing` names the question git cannot answer. */
export type Merge = Readonly<{ parents?: string; deleted?: string[]; touched?: string[]; failing?: "fetch" | "log" | "diff" }>;

/** What the guard command did with one merge: the status it exited with and what it printed. */
export type JudgedRun = { status: number | undefined; said: string };

/** Puts `console` and `process.exit` back the way they were. */
export type ConsoleRestore = () => void;

/** The stub that stands in for `process.exit` and `console` while the guard runs. */
export type ExitAndConsoleStub = { status: () => number | undefined; restore: ConsoleRestore };
