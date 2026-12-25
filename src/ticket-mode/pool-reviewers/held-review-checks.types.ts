import type { Hold } from "../merge-holds/decide.types.ts";

/** What a head is made of; `hold` null leaves no record, and `labels` null is a host that names no labels. */
export type World = Readonly<{ rollup?: unknown[]; log?: string | null; labels?: string[] | null; hold?: Hold | null; checksCut?: string; unrequiredRed?: string[]; record?: string; required?: string[] }>;

/** One check of the head: its name, its conclusion in lower case (null while it has none), and the address and times of its run. */
export type Check = Readonly<{ name: string; conclusion: string | null; detailsUrl: string | null; startedAt?: string; completedAt?: string }>;

/** A `deliberateRefusals` run that is not green: its job's address (null when the host names none), and whether it failed, so that its log has the reason. */
export type Refusal = Readonly<{ detailsUrl: string | null; failed: boolean }>;

/** A `deliberateRefusals` run that may be rerun: its job's address, the workflow run it belongs to, and whether it failed (else it was cancelled). */
export type RerunCandidate = Readonly<{ detailsUrl: string; run: string; failed: boolean }>;

/** A check with its conclusion as the host reports it. */
export type ConcludedCheck = { conclusion: string | null };
