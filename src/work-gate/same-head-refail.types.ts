/** One red-check order as the same-head refail tests read it back. */
export type RefailOrder = { session: string; cause: string; causeKey: string; prompt: string };
/** The minute a check run finished, and the name of its suite. */
export type CheckRunTiming = { minute: number; name?: string };
/** The options of the orders the tests read: whether the same-head refail switch is on. */
export type SameHeadRefailOptions = { sameHeadRefail?: boolean };
/** The switch a decision is made with, which the tests turn on and off. */
export type SameHeadRefailSwitch = { sameHeadRefail: boolean };
