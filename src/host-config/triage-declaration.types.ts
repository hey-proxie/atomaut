/** The triage a host declares: no triage (`none`), or the jev provider with the file its key is in and the confidence floor. */
export type TriageDeclaration = { provider: "none" } | { provider: "jev", keyPath: string, minConfidence: number };
