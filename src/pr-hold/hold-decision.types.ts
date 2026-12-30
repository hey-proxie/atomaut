/** The inputs of the hold decision: the sessions that hold the pull request, the session taking it, and whether `--steal` was passed. */
export type HoldDecisionGiven = { holders: string[]; session: string; steal: boolean; };

/** What taking a hold should do: whether to act, the exit code, the message, and the sessions it displaces. */
export type HoldDecision = { act: boolean; code: number; message: string; displaces: string[]; };
