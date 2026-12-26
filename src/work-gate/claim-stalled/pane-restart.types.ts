/** Whether an order or a queued delivery is a resume. */
export type ResumeFlag = { resume?: boolean };

/** A body that runs in a scratch directory and returns a value. */
export type ScratchBody<T> = (directory: string) => T;

/** An assertion that runs in a scratch directory. */
export type ScratchAssertion = (directory: string) => void;
