import type { ConditionalReads } from "./reads/read-memo-and-exit.ts";

/** Whether a session has ended: asked by its name, true when its label should no longer be asked for. */
export type SessionGoneTest = (session: string) => boolean;

/** The source of the ended-session test: a function that gives the test, or `null` to ask for every label. */
export type GoneTestSource = () => SessionGoneTest | null;

/** The fields of a thrown `gh` failure that carry its reason: its captured stderr and its message. */
export type GhFailureFields = { stderr?: unknown; message?: unknown };

/** What one read of the closed rows is asked with: the runner, the ended-session test, the conditional-read memo, and `setVerb`, which names the call a refusal is at. */
export type ClosedRowsRead = {
  run: (commandArguments: string[]) => string;
  goneTest: GoneTestSource | null;
  conditional: ConditionalReads | null;
  setVerb: (verb: string) => void;
};

/** The last refusal of the closed-rows read, as a line (`issue list: boom`), or `null` when the last read answered. */
export type ClosedRowsRefusal = { line: string | null };

/** The inputs of one aliased read of the closed rows: which kind of row, and how `gh` is run. */
export type ClosedRowsCarryingOptions = { kind: "issues" | "pullRequests"; run: (commandArguments: string[]) => string; };

/** The rows that owe an answer, as `rowsOwingAnswers` takes them: open rows, open pull requests, and the closed ones still owing. */
export type RowsOwingAnswersInput = { openRows: any[]; openPrs: any[]; closedRows: any[]; };

/** One order for a row whose `answer:` label has nothing said since it was applied: the holding session, the owed session, and when the label was set. */
export type BareAnswerOrderInput = { row: any; holder: string; owed: string; labelledAt: string; };
