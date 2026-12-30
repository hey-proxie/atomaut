/**
 * What a command without a report says of its tests: a report of one test, the command itself, from its exit code and output. A run in which no test ran has none, so that it is never a catch (HEY-439). PURE.
 */
import type { TestReport } from "../index.types.ts";
import type { CommandEnd } from "../index/verdict.types.ts";

/** The one entry that stands for the whole command, where a test file's name would be. */
export const WHOLE_COMMAND = "the test command";

/** The `Ran N tests` line of Python's unittest. */
const RAN = /^Ran (\d+) tests? in /gm;
const SKIPPED = /^(?:OK|FAILED) \((?:[^)\n]*, )?skipped=(\d+)/gm;
const LOAD_FAILURE = /Failed to import test module|unittest\.loader\._FailedTest|_ ERROR collecting |\d+ errors? during collection|=+ no tests ran/;
/** How a command ends that was killed, which a sandbox says as an exit code. */
const KILLED_EXIT = 137;

const summed = (output: string, pattern: RegExp): number => output.matchAll(pattern).reduce((sum, [, count]) => sum + Number(count), 0);

export const hasRanLine = (output: string): boolean => output.matchAll(RAN).next().done !== true;

/** The report of the command that ended as `end`. One that was killed, or in which no test ran, reports none. */
export function reportOfExit(end: CommandEnd): TestReport {
  const { code } = end;
  if (code === null || code === KILLED_EXIT || isWithoutTests(end)) return { tests: [] };
  return { tests: [{ testPath: WHOLE_COMMAND, fullName: "exit code", status: code === 0 ? "pass" : "fail" }] };
}

/** Whether no test ran, by what the `output` of a command says; `hasRanLine`, here `isExpected`, says the run without a fault printed unittest's count. */
function isWithoutTests({ output, hasRanLine: isExpected }: CommandEnd): boolean {
  if (LOAD_FAILURE.test(output)) return true;
  if (!hasRanLine(output)) return isExpected;
  const ran = summed(output, RAN);
  return ran === 0 || summed(output, SKIPPED) >= ran;
}
