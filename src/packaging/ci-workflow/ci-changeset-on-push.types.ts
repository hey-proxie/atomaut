

/** One run of `gate`'s script: the event, the result of each needed job, and whether the pull request is a draft. */
export type GateRequest = { event: string; results: Record<string, string>; draft?: boolean };

/** Whether `gate` would be green, and what its script said. */
export type GateReading = { ok: boolean; output: string };

/** A run that a failure is told by `name`. */
export type NamedGateRequest = GateRequest & { name: string };
