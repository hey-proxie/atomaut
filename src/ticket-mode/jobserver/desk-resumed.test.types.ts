import type { MadeDesk } from "./desk.test.support.types.ts";
import type { Ask, Lease } from "./index.types.ts";

/** The two ops that book a parked lease again. */
export type BackOp = "suite" | "resume";

/** An ask of a test, which names the process. */
export type TestAsk = Partial<Ask> & Pick<Ask, "pid">;

/** A desk whose process 1 has parked the lease it had `before`. */
export type ParkedDesk = MadeDesk & Readonly<{ before: Lease }>;

/** The cores a lease came back with, and what its command, stopped for memory, is told and learnt with. */
export type Stopped = Readonly<{ cores: number; learnt: readonly unknown[] }>;
