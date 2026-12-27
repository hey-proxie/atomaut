/**
 * The tracker as the gate asks it: who added each label of each row, each incident item, and what was written. `unreadable` makes every read throw. `reads` and `writes` are the code host's operations the gate called
 * (A11-160, step 6: the gate asks the code host by name, and the fake code host answers from this world); what the plugin sends to GitHub for them is asserted in `plugins/github/rows/gate-reads.test.ts`. `actors` holds, per label and row, the `labeled` actors oldest first, one per line; `items` is keyed `#889` or `owner/repo#889`.
 */
/** The steps of one test, given the temporary directory they may write to. */
export type TemporaryDirectoryBody<T> = (directory: string) => T;

/** Puts the standard error stream back the way it was. */
export type StderrRestorer = () => void;
