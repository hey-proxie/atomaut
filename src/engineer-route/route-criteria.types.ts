/**
 * One example row of ours whose merge settled an answer. The examples are real rows whose answer is known. `merged` is `git diff --numstat` of that merge, less the
 * `.acceptance/` and `.changeset/` files; first-pass CI is in no log this module can read.
 */
export type Example = { row: string; what: string; merged: string };

/** One level of a score: its summary, the signals that place a row at it, and the examples that settled it. */
export type Level = { summary: string; signals: readonly string[]; examples: readonly Example[] };

/** One option of a question: what it covers, what it is not for, and the examples that settled it. */
export type Option = { what: string; notFor: string; examples: readonly Example[] };

/** The two options of a yes/no question. */
export type YesNo = Readonly<Record<"yes" | "no", Option>>;
