/** Where the record issue's repository is read from: `read` gives it, or `null` when it cannot be determined. */
export type RecordRepository = { read: () => string | null };

/** What `buildQuestion` learned about an order, for `actionsFor`: whether its flag was held on the record issue. */
export type OrgHealthReading = { flagHeld: boolean };

/** The flag and whether it is held, which the question's text is built from. */
export type QuestionState = { flag: string | null; flagHeld: boolean };

/** The answer a run gives, before its shape is checked against what the class permits. */
export type OrgHealthAnswer = { answer?: unknown; text?: unknown };

/** An assertion block, run with a fixture in place. */
export type CheckBlock = () => void;
