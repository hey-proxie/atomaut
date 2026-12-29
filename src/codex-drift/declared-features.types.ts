import type { Finding } from "../agents/codex-drift.types.ts";

/** The config's declared features, with the note and the finding of a missing or unreadable config. */
export type DeclaredFeatures = { declared: Set<string>, configNote: string, configFinding: Finding | null };

/** What reading the declared features gave: the features, or the cause of the read's failure. */
export type DeclaredReading = { declared: Set<string> } | { cause: unknown };
