/** The waiting outcome a test writes for a ticket: the jobs it waits on and the time it was written. */
export type WaitingOutcome = { jobs: readonly string[]; at: number };
