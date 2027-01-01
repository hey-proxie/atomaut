/**
 * What a command without a report says of its tests: a report of the command itself, from its exit code and output, and of the tests its output says were skipped. A run in which no test ran has no entry
 * that passed or failed, so that it is never a catch (HEY-439). PURE.
 */
import { stripVTControlCharacters } from "node:util";

import type { TestReport } from "../index.types.ts";
import type { CommandEnd, Count, Counts, NamedTest, SkippedReading } from "../index/verdict.types.ts";

/** The one entry that stands for the whole command, where a test file's name would be. */
export const WHOLE_COMMAND = "the test command";

/** The `Ran N tests` line of Python's unittest. */
const RAN = /^Ran (\d+) tests? in /gm;
const SKIPPED = /^(?:OK|FAILED) \((?:[^)\n]*, )?skipped=(\d+)/gm;
const LOAD_FAILURE = /Failed to import test module|unittest\.loader\._FailedTest|_ ERROR collecting |\d+ errors? during collection|=+ no tests ran/;
/** How a command ends that was killed, which a sandbox says as an exit code. */
const KILLED_EXIT = 137;

/** The summary lines of `node --test`, with `ℹ` in its spec form and `#` in TAP. */
const NODE_COUNT = /^[ℹ#] (?<kind>pass|fail|skipped) (?<count>\d+)$/gm;
/** The summary of rstest's Markdown form, which it prints where an agent started it. */
const RSTEST_JSON_COUNT = /"(?<kind>passed|failed|skipped)Tests": (?<count>\d+)/g;
/** The `Tests` line of rstest's default form, not its `Test Files` line. */
const RSTEST_LINE = /^ *Tests +\d+ (?:passed|failed|skipped|todo)(?: \| \d+ \w+)* \(\d+\) *$/gm;
const RSTEST_PART = /(?<count>\d+) (?<kind>passed|failed|skipped)/g;
/** A skipped test of `node --test`'s spec form: its name stands before its time. */
const NODE_SKIPPED_NAME = /^ *﹣ (.+) \([\d.]+ms\) # .*$/gm;
/** The list under `### Skipped` of rstest's Markdown form. */
const RSTEST_SKIPPED = /^### Skipped\n\n((?:- .*\n?)+)/gm;

const summed = (output: string, pattern: RegExp): number => output.matchAll(pattern).reduce((sum, [, count]) => sum + Number(count), 0);

export const hasRanLine = (output: string): boolean => output.matchAll(RAN).next().done !== true;

/** The report of the command that ended as `end`. One that was killed, or in which no test ran, has no entry that passed or failed. */
export function reportOfExit(end: CommandEnd): TestReport {
  const { code } = end;
  if (code === null || code === KILLED_EXIT || isNeverLoaded(end)) return { tests: [] };
  const output = stripVTControlCharacters(end.output);
  const counts = countsOf(output);
  if (isWithoutTests(end, counts)) return { tests: [], isAllSkipped: counts !== undefined && counts.skipped > 0 };
  const whole = { testPath: WHOLE_COMMAND, fullName: "exit code", status: code === 0 ? "pass" : "fail" };
  if (counts === undefined) return { tests: [whole], isUncounted: true };
  const { tests, unnamed } = skippedOf(output, counts.skipped);
  return { tests: [whole, ...tests], ...(unnamed > 0 && { unnamedSkipped: unnamed }) };
}

/** Whether a module did not load by the `output`, or it has no count of unittest's where the run without a fault had one, which `isExpected` says. */
const isNeverLoaded = ({ output, hasRanLine: isExpected }: CommandEnd): boolean => LOAD_FAILURE.test(output) || (isExpected && !hasRanLine(output));

/** Whether no test passed or failed, by the `counts` of the `output` of a command. unittest's are believed whatever the exit `code`, another runner's only with some skipped and exit 0. */
function isWithoutTests({ code, output }: CommandEnd, counts: Counts | undefined): boolean {
  if (counts === undefined || counts.passed + counts.failed > 0) return false;
  return hasRanLine(output) || (code === 0 && counts.skipped > 0);
}

/** How many tests passed, failed and were skipped, over every summary `output` has; undefined where it has none that is known. */
function countsOf(output: string): Counts | undefined {
  const counted = [...runnerCounts(output), ...unittestCounts(output)];
  if (counted.length === 0) return undefined;
  const of = (kind: string): number => counted.reduce((sum, each) => sum + (each.kind.startsWith(kind) ? each.count : 0), 0);
  return { passed: of("pass"), failed: of("fail"), skipped: of("skip") };
}

/** The counts of `node --test` and rstest in `output`. */
function runnerCounts(output: string): Count[] {
  const lines = output.match(RSTEST_LINE) ?? [];
  const matches = [...output.matchAll(NODE_COUNT), ...output.matchAll(RSTEST_JSON_COUNT), ...lines.flatMap((line) => line.matchAll(RSTEST_PART).toArray())];
  return matches.map(({ groups }) => ({ kind: groups?.kind ?? "", count: Number(groups?.count) }));
}

function unittestCounts(output: string): Count[] {
  if (!hasRanLine(output)) return [];
  const skipped = summed(output, SKIPPED);
  return [{ kind: "pass", count: Math.max(0, summed(output, RAN) - skipped) }, { kind: "skip", count: skipped }];
}

/** The skipped tests `output` names, as entries of a report, and how many of the `count` it says were skipped it does not name. */
function skippedOf(output: string, count: number): SkippedReading {
  const node = output.matchAll(NODE_SKIPPED_NAME).map(([, fullName]) => ({ testPath: "", fullName })).toArray();
  const rstest = output.matchAll(RSTEST_SKIPPED).flatMap(([, list]) => list.trimEnd().split("\n").map(rstestName)).toArray();
  const named = new Map([...node, ...rstest].map((each) => [JSON.stringify(each), { ...each, status: "skip" }]));
  return { tests: named.values().toArray(), unnamed: Math.max(0, count - named.size) };
}

/** The test that `line`, as `- file :: name`, of rstest's list names. */
function rstestName(line: string): NamedTest {
  const [testPath, ...name] = line.slice(2).split(" :: ");
  return name.length === 0 ? { testPath: "", fullName: testPath } : { testPath, fullName: name.join(" :: ") };
}
