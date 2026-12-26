/** The types of gate-outcome.ts. */

/** What the tick kept of the gate's run: its status and output, and whether it was killed at its budget (with the whole orders it printed). */
export type GateOutcome = { overBudget: boolean; handed: string[] | undefined; gateStatus: number | null; gateStdout: string; };

/** What the tick does next after the gate: whether it delivers the orders, the exit code when it does not, and why. */
export type GateDecision = { deliver: boolean; exit?: number; why?: string; };

/** How many authored orders are queued for delivery. */
export type QueuedOrders = { queued?: number; };
