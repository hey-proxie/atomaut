/**
 * What a review round's `done` does with its ticket: `complete` it now, `ask` a person, or `wait` for the pull requests still open, with the `reason` that says which.
 */
export type SettleStep = Readonly<{ do: "complete" }> | Readonly<{ do: "wait" | "ask"; reason: string }>;
