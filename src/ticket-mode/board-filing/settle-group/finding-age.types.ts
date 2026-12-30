import type { Pending } from "../pending.types.ts";

/** What of a filing says how old it is: its kind, and since when the board has seen it. */
export type Dated = Readonly<{ kind: Pending["kind"]; since: number }>;

/** The time now (ms), and the age in days past which a ticket says how old its finding is, or undefined for the default. */
export type AsOf = Readonly<{ now: number; staleDays: number | undefined }>;
