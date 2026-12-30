/**
 * The fixtures `step-parts.test.ts` shares with the test files of the modules split out of its subject.
 */
import type { PlanStep } from "./plan-steps.types.ts";

export const record = (to: number): PlanStep[] => Array.from({ length: to }, (_, i) => ({ step: i + 1, of: 4 }));
export const step = (at: number, of = 4): PlanStep => ({ step: at, of });
