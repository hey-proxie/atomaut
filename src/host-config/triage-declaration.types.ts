/** The triage a host declares: no triage (`none`), or the jev provider with the file its key is in and the confidence floor. */
export type TriageDeclaration = { provider: "none" } | { provider: "jev", keyPath: string, minConfidence: number };

/** What a `jev` triage is made of, as read: the file its key is in, or undefined when the block names none, and the file the block came from. */
export type JevTriageParts = Readonly<{ keyPath: string | undefined; minConfidence: number; source: string }>;
