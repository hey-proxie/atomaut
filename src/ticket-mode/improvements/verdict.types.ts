import type { Verdict } from "./ledger.types.ts";

/** How an attempt ended, and why in words. */
export type Ending = Readonly<{ verdict: Verdict; reason: string }>;
