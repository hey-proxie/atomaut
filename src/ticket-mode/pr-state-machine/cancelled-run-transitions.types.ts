/** The reruns of the cancelled runs that block a head, as the run's log records them (A11-403): taken by the host, refused by it, and whether the board stopped. */
export type CancelledTries = Readonly<{ taken: number; refused: number; stopped: boolean }>;

/**
 * What the board does about the cancelled runs that block an approved, armed head: nothing more (`leave`: it stopped, whose line the card shows, or the host refused {@link MAX_REFUSALS} reruns, each of which the run's timeline shows),
 * `ask-busy` the code host whether a run of the workflow is in progress there, `wait` while one is, `stop` and say so, or `rerun` one. `reason` says why it leaves or waits.
 */
export type CancelledStep = Readonly<{ do: "ask-busy" | "stop" | "rerun" }> | Readonly<{ do: "leave" | "wait"; reason: string }>;
