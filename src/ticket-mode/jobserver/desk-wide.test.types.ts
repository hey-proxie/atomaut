import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Lease } from "./index.types.ts";

/** A desk with a wide lease and the other that holds the cores beside it. */
export type Started = MadeDesk & Readonly<{ lease: Lease; other: Lease }>;
