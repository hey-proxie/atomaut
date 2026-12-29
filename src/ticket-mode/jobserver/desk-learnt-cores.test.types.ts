import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Lease } from "./index.types.ts";

/** A desk with the lease its command was given. */
export type StartedDesk = MadeDesk & Readonly<{ lease: Lease }>;

/** Which lease is parked, and by which op it is asked for again. */
export type ParkedAsk = Readonly<{ wide: boolean; op: "suite" | "resume" }>;
