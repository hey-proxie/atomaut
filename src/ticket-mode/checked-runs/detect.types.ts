import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";

/** A finished run whose worker wrote `checked`. */
export type CheckedRun = Entry & Readonly<{ outcome: Extract<Outcome, { kind: "checked" }> }>;

/** What is left of a ticket that stays open, and who acts on it. */
export type Left = Readonly<{ left: string; who: string }>;
