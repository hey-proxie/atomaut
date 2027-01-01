/**
 * Whether one run of a case's tests passes: every target and every guard passed. What was set aside is not looked at. A test that is missing did not pass, and neither does a run with no report. PURE.
 * Calibration proves a case with this same function.
 */
import type { Expected, TestRun } from "./scoring.types.ts";
import { keyOf } from "./test-report.ts";

export function isPassingRun({ targets, guards }: Expected, run: TestRun | null): boolean {
  return run !== null && [...targets, ...guards].every((test) => run.get(keyOf(test))?.status === "passed");
}
