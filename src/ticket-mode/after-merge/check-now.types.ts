// @ts-check
/** An operator's `check_now`: when it is asked, and who asked when the call says. */
export type CheckNow = Readonly<{ now: number; who?: string }>;
