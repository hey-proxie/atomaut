/**
 * One thing that may reach a person: the `id` a stop names it by, a short `label` the board's card starts with, and the `words` a brief quotes.
 * A stop names its item by its id, which is checkable where free text is not.
 */
export type EscalationItem = Readonly<{ id: string; label: string; words: string }>;

/** The outcome a run wrote, as far as the item it names is concerned: its kind, and the reason and item id it may carry. */
export type StopOutcome = Readonly<{ kind: string; reason?: string; escalation?: string }>;

/** Tells whether a reason is the one the run wrote. */
export type ReasonTest = (reason: string) => boolean;

/** The problem a checked outcome file has, as the check words it. */
export type OutcomeProblem = { problem: string };
