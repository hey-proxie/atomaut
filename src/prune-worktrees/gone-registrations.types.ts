import type { WorktreeGit } from "./index.types.ts";
import type { PruneReport } from "./index.types.ts";
/** What taking away the gone registrations runs with: the git reader, the clock, the dry-run flag and the report. */
export type Take = { git: WorktreeGit; now: number; dryRun: boolean; report: PruneReport; };
/** An error that may carry a `code` of any type, as Node's system errors do. */
export type ErrorWithCode = { code?: unknown };
/** A refusal, with the reason it was given. */
export type Refusal = { reason: string; };

/** Where a registration's pin ref points, or `null` when it points nowhere. */
export type PinReading = { ref: string | null; };
