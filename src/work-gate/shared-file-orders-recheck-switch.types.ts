/** An order the re-check tests read back: its session, cause, subject, prompt and cause key. */
export type RecheckOrder = { session: string; cause: string; subject: string; prompt: string; causeKey: string };
/** The clock and the re-check reading a tick is given, as the tests pass them. */
export type RecheckOptions = { nowMs?: number; recheck?: boolean };
/** The switch a decision is made with: whether the re-check is on. */
export type RecheckSwitch = { recheck: boolean };
