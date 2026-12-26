import type { Entry as DependencyEntry } from "../dependency-updates/filed.types.ts";

/** Where the check's fix stands: the key its current record is under, and that record, or undefined when nothing was asked for under it yet; and the last fix of the chain that merged, or null when none has. */
export type CurrentFix = Readonly<{ key: string; entry: DependencyEntry | undefined; lastMerged: string | null }>;

/** The check a fix is read for, and whether a ticket's pull request merged. */
export type CheckFixOptions = Readonly<{ check: string; merged: TicketMerged }>;

/** Whether a fix ticket's pull request merged. */
export type TicketMerged = (ticket: string) => boolean;

/** A link of a fix's chain: the key of its record, and the last fix of the chain that merged. */
export type FixLink = { key: string; lastMerged: string | null };

/** A link of a fix's chain that is merged: its key, and the ticket that merged. */
export type MergedFixLink = { key: string; lastMerged: string };
