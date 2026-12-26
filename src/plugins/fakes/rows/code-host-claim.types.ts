import type { FakeRow, FakeRowsWorld } from "../code-host-rows.ts";
/** What the claim reads of the world beyond its rows. */
export type FakeClaim = {
  /** A row's REST answer when it is not a row (the words the claim refuses in), and a row's comments' when they are not a list of pages. */
  unreadable: Map<number, string>;
  commentsUnreadable: Map<number, string>;
  /** An edit of a row's labels that exits well and changes nothing. The decline's read-back exists to catch such an edit. */
  dropEdits: boolean;
  /** An edit of a row's labels whose removals land and whose additions do not (#677: the edit is not atomic). */
  dropAdds: boolean;
};

/** An error a child process throws, with the standard error it printed. */
export type ExecFailure = Error & { stderr?: string };

/** The answer of a test's row read over REST: the row's title and state. */
export type RestRowAnswer = { row: { title: string; state: string } };

/** The label set of one row, as a fake writes it. */
export type RowLabelsSet = Readonly<{ repo: string; number: number; labels: readonly string[] }>;

/** The labels one row loses and gains, as a fake edits them. */
export type RowLabelsEdit = Readonly<{ repo: string; number: number; remove: readonly string[]; add: readonly string[] }>;

/** The arguments of a REST read of one row: the world, what it reads, the rows that cannot be read, and the reader of a row. */
export type RestReadArguments<Answer> = Readonly<{ world: FakeRowsWorld; name: string; target: { repo: string; number: number }; unreadable: Map<number, string>; read: (row: FakeRow) => Answer }>;

/** A REST read that the fake could not make: the reason it is unreadable. */
export type UnreadableRead = { unreadable: string };
