import type { Waiter } from "./desk.types.ts";
import type { Ledger } from "./index.types.ts";

/** What the order of cores is judged on: the asks that wait, in the order they asked, the leases, and whether a unit is a run the board queued itself. */
export type Asks = Readonly<{ waiters: readonly Waiter[]; ledger: Ledger; isFilled: (unit: string | null) => boolean }>;
