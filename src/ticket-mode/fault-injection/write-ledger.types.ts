/** One write the board made outside itself: the ticket it was for and what it was for. Two with the same ticket and purpose are the same action made twice. */
export type ExternalWrite = Readonly<{ key: string; purpose: string }>;

/** What the ledger reads of the fixture's pull requests: whose a pull request is, and which state of it a write answers. */
export type PullAnswers = Readonly<{
  keyOf: (url: string) => string;
  stateOf: (url: string) => string;
}>;

/** One operation of a fake, as the ledger wraps it. */
export type RecordedOperation = (...operationArguments: unknown[]) => unknown;

/**
 * What an operation's call was for, or null when the call changed nothing, such as a state move of a ticket already there. It is given the operation's answer and its arguments.
 */
export type PurposeOf = (answer: unknown, operationArguments: readonly unknown[]) => ExternalWrite | null;

/** The operations of one fake that write, each with what its call was for. */
export type Purposes = Readonly<Record<string, PurposeOf>>;

/** What recording one operation takes: the fake it is called on, what its call was for, and the record. */
export type Recording = Readonly<{ fake: object; purposeOf: PurposeOf; writes: ExternalWrite[] }>;

/** What `moveToWorkingState` answers, as far as the ledger reads it: null in `moved` when the ticket was already there. */
export type MoveAnswer = Readonly<{ moved: unknown }>;

/** The pull request a request to merge a stack names. */
export type StackRequest = Readonly<{ repo: string; number: number }>;
