/** The shapes only `run-clock.test.ts` makes. */
import type { OnTime } from "./run-clock.types.ts";

/** The one timer a test's clock has armed. */
export type MadeUpTimer = Readonly<{ ms: number; end: OnTime }>;
