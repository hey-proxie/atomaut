import type { TicketCi } from "./store.types.ts";

/** What the board does about a ticket's CI at `weighted` minutes: nothing, the one warning, or a hold at `multiple` times the budget (2 for the first hold). */
export type BudgetStep = Readonly<{ kind: "none" }> | Readonly<{ kind: "warn" }> | Readonly<{ kind: "hold"; multiple: number }>;

/** How a card shows a ticket's CI against its budget: under it, over it, or at twice it and held. */
export type BudgetState = "ok" | "over" | "held";

/** What the board holds of a ticket's warning, holds and first full read, which decide whether a step is due. */
export type BudgetRecord = Pick<TicketCi, "warned" | "held" | "heldBudget" | "heldAt" | "historyReadAt" | "total">;

/** The budget and the time a hold is judged at. */
export type HoldClock = Readonly<{ budget: number; now: number }>;

/** Options of the warning text: whether the run is advisory only. */
export type PromptOptions = Readonly<{ advisory?: boolean }>;
