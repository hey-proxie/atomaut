import type { settledVerdictOrder } from "../../work-gate/pr-orders/pr-gate-readings.ts";

/** One verdict case: the verdict found, the heads it was checked at, and the verify stamp the pull request carries, if any. */
export type VerdictCase = { found: Parameters<typeof settledVerdictOrder>[1]; heads: Parameters<typeof settledVerdictOrder>[2]; verifyStamp: unknown };
