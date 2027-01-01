/**
 * What `check:changed -- --plan` printed, read for the test files it would run. PURE.
 */
import type { PlannedTests } from "./calibrate.types.ts";

/** The line that heads the selection, in every version of the plan. */
const SELECTION = /^tests: \d+ of \d+: (.*)$/;
const SELECTED = /^ {2}([^\s:]+\.test\.(?:ts|tsx|mjs)): /;

/** Whether `path` names a test file. */
export const isTestFile = (path: string): boolean => /\.test\.(?:ts|tsx|mjs)$/.test(path);

/** The tests the plan in `output` selects, or null when it holds no selection. */
export function plannedTests(output: string): PlannedTests | null {
  const lines = output.split("\n");
  const at = lines.findIndex((line) => SELECTION.test(line));
  if (at === -1) return null;
  const isWholeSuite = (SELECTION.exec(lines[at]) as RegExpExecArray)[1].startsWith("FALLBACK");
  const files = isWholeSuite ? [] : lines.slice(at + 1).flatMap((line) => SELECTED.exec(line)?.[1] ?? []);
  return { isWholeSuite, files };
}
