import type { PoolContext } from "../pool/pool-context.ts";

/** A source of the board's signals: the name a failure is logged under, and what writes its list. */
export type BoardSignalSourceRun = Readonly<{ name: string; sync: (context: PoolContext) => Promise<void> }>;
