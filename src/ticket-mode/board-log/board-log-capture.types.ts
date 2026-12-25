// @ts-check
/** The type of the act a test runs while the board logs: any async work. */

/** An act whose board log lines are captured while it runs. */
export type CapturedAct = () => Promise<unknown>;
