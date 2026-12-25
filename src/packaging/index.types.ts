/** An order a work-gate tick writes, as the packaging tests read it: the session it is for, its cause, subject, prompt and cause key. */
export type GateOrder = { session: string; cause: string; subject: string; prompt: string; causeKey: string };
