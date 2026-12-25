/** The body of a test that runs inside a fresh root directory. */
export type RootBody = (root: string) => void;
/** The four state paths a child reader prints, as the gate, vocabulary and shadow modules name them. */
export type ReadStatePaths = { DRAIN_MARKER: string; REVIEWER_STATE_DIR: string; LIVE_STATE_DIR: string; ledger: string };
/** One unusable value that must be refused, with what was wrong and the message the refusal must match. */
export type RefusalExpectation = { what: string; message: RegExp };
/** The error a candidate reports for one of its differences, when it has one. */
export type CandidateDifference = { error?: string };
/** An order as a record names it, by its subject and its discriminator. */
export type SubjectDiscriminator = { subject: string; discriminator: string };
