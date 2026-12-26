/** A fixture gate that answers one tick's reads with the orders it likes. */
export type FixtureGate = (reads: unknown) => FixtureOrder[];
/** One fixture order, in `decide()`'s shape. */
export type FixtureOrder = { causeKey: string; session: string; cause: string; subject: string; discriminator: string; prompt: string };
/** The reads of a fixture tick that names one pull request. */
export type PrReads = { pr: number };
/** The reads of a fixture tick that names its own tick number. */
export type TickNumberReads = { tick: number };
