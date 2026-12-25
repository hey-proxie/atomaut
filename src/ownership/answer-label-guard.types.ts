/** The facts the answer label is judged by: the row's state, its newest comment, the session the label would wake and when the label was already added. */
export type AnswerLabelFacts = {
  /** The row's state as the writer read it: `OPEN` or `CLOSED` (any case). */
  state: string;
  /** The row's newest comment (by anyone), or `null` for a row with none. `createdAt` is an ISO timestamp. */
  lastComment: LastComment | null;
  /** The session the label would wake (the part after `answer:`). */
  session: string;
  /** When `answer:<session>` was ALREADY added to this row (the `labeled` events): a label given after the newest comment has been raised for it, and is not raised again. */
  labelledAt?: string[];
};

/** The row's newest comment as the guard reads it: its text, and when it was written when that is known. */
export type LastComment = { body: string; createdAt?: string };
