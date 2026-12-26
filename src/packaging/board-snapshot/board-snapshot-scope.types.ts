/** The answer a request gives for one issue: the text GitHub would return for it. */
export type IssueAnswer = (issue: number) => string;

/** The seam a read goes through: it takes the arguments of one read and answers with the text GitHub would give. */
export type SnapshotRequest = (arguments_: string[]) => string;

/** What one touched issue's response reports: the item count, when it is not the number of items the response lists. */
export type TouchedOptions = { totalCount?: number };

/** What the fake board holds for the issues seeded on it: the Status of their items, whether they are on it, and a read that fails. */
export type BoardFacts = { status?: string; onBoard?: boolean; failure?: Error };

/** The setup of a fake board: the issues seeded on it, beside the facts they hold. */
export type BoardSetup = BoardFacts & { issues?: number[] };

/** A step that may throw, which the test runs and then reads the message of. */
export type Attempt = () => void;

/** The values a case sets for the context a scoped snapshot is taken with. */
export type ContextOverrides = {
  at?: Date;
  disk?: Set<string>;
  log?: (line: string) => void;
  writeFile?: (path: string, data: string) => void;
};

/** A snapshot file on record: where it was written, and when it was taken. */
export type TakenSnapshot = { path: string; takenAt: Date };

/** An item of a snapshot, read for its number only. */
export type NumberedItem = { number: number };
