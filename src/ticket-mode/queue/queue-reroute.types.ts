import type { Entry, Outcome } from "./queue-entries-and-outcomes.ts";

/** What `finish` records of the run that ended: its tokens and Claude session. */
export type RunRecord = Readonly<{ tokens?: Entry["tokens"]; session?: string; outcomeRun?: Entry["outcomeRun"] }>;

/** Where a run that ended `wrong-repo` is moved, when, and the record it keeps. */
export type RerouteOptions = Readonly<{ outcome: Outcome; repo: string; now: number; record?: RunRecord }>;
