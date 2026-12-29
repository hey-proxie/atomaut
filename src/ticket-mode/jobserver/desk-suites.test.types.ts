import type { AskedDesk, MadeDesk } from "./desk.test.support.types.ts";

/** A desk with a suite that waits `first`, short of memory, beside the `running` lease. */
export type ShortFirst = MadeDesk & { first: AskedDesk; running: AskedDesk };
