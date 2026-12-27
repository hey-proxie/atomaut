/** The body of a test that runs inside a fresh root directory. */
export type RootBody = (root: string) => void;
/** The three state paths a child reader prints, as the gate, vocabulary and wake modules name them. */
export type ReadStatePaths = { DRAIN_MARKER: string; REVIEWER_STATE_DIR: string; ledger: string };
/** One unusable value that must be refused, with what was wrong and the message the refusal must match. */
export type RefusalExpectation = { what: string; message: RegExp };
/** One child run on a fixture host: the directory of its `host.json`, the value of the variable, and the `stateDir` the host declares. */
export type CopyRun = { root: string; shadowDirectory: string | undefined; hostStateDirectory?: string };
