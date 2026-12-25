// @ts-check
/**
 * It imports nothing and names no command of the tracker's own CLI, so an adapter for another tracker re-implements the table in ADR 0046 decision 5 and no consumer. The source test beside it (`ticket-port.test.ts`) enforces both
 */

// Kept for a test in a held folder, which imports these two from this file (its types are in port.types.ts).
export type { Decision, ItemRef } from "./port.types.ts";
