import type { AskedDesk, MadeDesk } from "../desk.test.support.types.ts";

/** A desk with a suite that waits `first`, short of memory, beside the `running` lease. */
export type ShortFirst = MadeDesk & { first: AskedDesk; running: AskedDesk };

/** How a waiter asks to book a lease again: as a `suite` or not, and the `id` it names. */
export type ResumedAsk = { suite?: boolean; id?: string };
