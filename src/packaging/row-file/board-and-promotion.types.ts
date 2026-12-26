/** The outcome of one board step: done, or refused with the message that says what to do. */
export type BoardOutcome = { ok: true } | { ok: false; message: string };

/** The refused outcome of one board step, read for its message. */
export type FailedBoardOutcome = { message: string };

/** The outcomes a fake board step is given: whether the Status move succeeds, and whether adding the item to the project fails. */
export type BoardStepGiven = { moved: boolean; addFails?: boolean };

/** The starting state of a fake row and what the fake injects into its label writes and Status move. */
export type FakeRowOptions = {
  labels?: string[];
  state?: "OPEN" | "CLOSED";
  body?: string;
  status?: string;
  failLabelWrite?: boolean;
  additiveLabelWrite?: boolean;
  claimedDuringStatusMove?: string[];
  onLabelWrite?: () => void;
};

/** One label write the fake row received: the repository, the row number and the labels it set. */
export type LabelWrite = { repo: string; number: number; labels: string[] };
