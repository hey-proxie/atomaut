/** A firing that could not ask the question at all: the listing or the #914 comment failed, so nothing was woken. */
export type CannotAskFiring = { kind: "cannot-ask", message: string };
/** The outcome of one firing: cannot ask, quiet (no row open), not woken (the seat could not take the order), or woke. */
export type FiringResult = CannotAskFiring | { kind: "quiet", comment: string } | { kind: "not-woken", comment: string, why: string } | { kind: "woke", comment: string, wakeReport: string | null };
/** The seams the wake half of a firing reads and writes through: the seat's herdr runner, its usage allowance and the clear's settle. */
export type WakeSeams = { herdrRun: (arguments_: string[]) => string; allowance: (label: string) => string | null; sleep: ((ms: number) => void) | undefined; };
/** A fleet-gated row as the firing reads it: its number and its comments. */
export type FleetGatedRow = { number: number; comments: unknown[]; };
/** A row the firing names in its comment and its order: only its number is needed. */
export type NumberedRow = { number: number; };
/** The rows the firing listed, or the message saying the listing could not be asked. */
export type FleetGatedListing = { issues: FleetGatedRow[] } | { message: string };
/** What a firing reads and writes through, each part defaulting to the real one. */
export type PerformFiringDependencies = {
  herdrRun?: (arguments_: string[]) => string; stateDir?: string; allowance?: (label: string) => string | null;
  now?: () => string; sleep?: (ms: number) => void;
};
