// @ts-check
import type { WaitsFor } from "./wait-event.types.ts";

/** What a verifier run said when the data did not cover enough yet (HEY-220): the check `id`, when to read it again, what it saw, and the event that would settle the wait when it named one (HEY-469). */
export type ReadAgain = Readonly<{ id: string; readAgainAt: number; evidence: string; waitsFor?: WaitsFor }>;

/** How a check is held again: until when, why, and the event the run named. */
export type Postponement = Readonly<{ dueAt: number; why: string; waitsFor?: WaitsFor }>;
