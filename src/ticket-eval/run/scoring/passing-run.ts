/**
 * Whether one run of a case's tests passes: every target, guard and clean file passed. What was set aside is not looked at. A test that is missing did not pass, and neither does a run with no
 * report. PURE. Calibration proves a case with this same function.
 */
import type { Expected, TestRun } from "./scoring.types.ts";
import { keyOf } from "./test-report.ts";

export function isPassingRun({ targets, guards, cleanFiles }: Expected, run: TestRun | null): boolean {
  const expected = [...targets, ...guards, ...cleanFiles.map((file) => ({ file, title: "" }))];
  return run !== null && expected.every((test) => run.get(keyOf(test))?.status === "passed");
}
