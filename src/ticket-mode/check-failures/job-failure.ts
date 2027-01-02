// @ts-check
/**
 * Why a job failed, read from its whole log: the first failed test it names, else the error it ended on. The lane and `pr` both read a log through here. PURE.
 *
 * Only a line in the form of a failure names a test as failed: a file's path in any other line says nothing of how its tests went.
 */
import { stripAnsi } from "../../lib/text/strip-ansi.ts";
import { withSecretsReplaced } from "../../monitoring/secret-text.ts";
import type { JobFailure, NamedTest } from "./job-failure.types.ts";

/** The most characters of the error a job ended on: enough to reach the file an error of the test run is about. */
const ERROR_CHARS = 500;

/** The most lines of the error of a global teardown that are read. */
const TEARDOWN_LINES = 4;

const TIMESTAMP = /^\u{FEFF}?\d{4}-\d\d-\d\dT[\d:.]+Z ?/u;
const REPORT_HEADING = /^### \[F\d+\] (.+)$/;
/** A TAP `not ok N - name`, or a runner's `FAIL <name>` and its crosses. */
const FAILED_LINE = /^\s*(?:not ok\s+\d+\s+-\s+(.+)|(?:FAIL|✖|✗|×)\s+(.+))$/;
/** unittest's heading of a failed test, `FAIL: test_x (module.Class.test_x)`, with what a subtest adds. The parentheses keep out any other line that starts with `ERROR:`. */
const UNITTEST_LINE = /^(?:FAIL|ERROR): (\S+) \(([\w.]+)\)(?: .*)?$/;
/** pytest's line of its short summary, `FAILED path::name - why`. */
const PYTEST_LINE = /^FAILED (\S+\.py)::(.+?)(?: - .*)?$/;
/** What follows a cross or `not ok` without being a failed test: a reporter's heading, a linter's count, a TAP directive. */
const NOT_A_TEST = /^(?:failing tests:$|\d+ problems?\b)|# (?:TODO|SKIP)\b/i;
/** The time a reporter prints after a test's name, which differs from run to run. */
const DURATION = /\s+\(\d+(?:\.\d+)?\s?m?s\)$/;
const PASSED_LINE = /^\s*(?:[✓✔√]|ok \d+\b)/;
const TABLE_ROW = /^\s*\|/;
/** A line of the runner's own, such as a group's edge; an `##[error]` says something. */
const MARKER_LINE = /^##\[(?!error\])/;
/** The exit code every failed step ends on, which names no reason. */
const EXIT_LINE = /^##\[error\]Process completed with exit code/;
const STACK_FRAME = /^\s*at /;
const TEARDOWN_ERROR = /^\s*Error during global teardown\b/;

/**
 * A job log's lines without the colour codes and the runner's timestamps. PURE.
 * @param log the job's log, as the runner printed it
 */
export const plainLines = (log: string): string[] => log.split("\n").map((line) => stripAnsi(line.replace(TIMESTAMP, "")).trimEnd());

/**
 * Whether `line` says that something passed: a ticked test, or a row of a table of timings. PURE.
 * @param line a plain line of a log
 */
export const isPassedLine = (line: string): boolean => isPassedResult(line) || TABLE_ROW.test(line);

/**
 * Whether `line` is a passed test's own line: ticked, or a TAP `ok N`. PURE.
 * @param line a plain line of a log
 */
export const isPassedResult = (line: string): boolean => PASSED_LINE.test(line);

/**
 * Whether `line` is the runner's line for a step's exit code. PURE.
 * @param line a plain line of a log
 */
export const isExitLine = (line: string): boolean => EXIT_LINE.test(line);

/** Whether `line` may be quoted as what was said before an error. */
const isTelling = (line: string): boolean => line.trim() !== "" && !MARKER_LINE.test(line) && !EXIT_LINE.test(line) && !STACK_FRAME.test(line) && !isPassedLine(line);

/** Whether `line` is past the end of a teardown's error. */
const isPastError = (line: string): boolean => line.trim() === "" || line.startsWith("##[") || STACK_FRAME.test(line);

/**
 * Why the job of `log` failed, or null when it names neither a failed test nor an error. What it answers has its credentials hidden. PURE.
 * @param log the job's log, as the runner printed it
 */
export function jobFailureOf(log: string): JobFailure | null {
  const lines = plainLines(log);
  const test = redactedTestOf(lines);
  if (test !== null) return { kind: "test", text: test.name };
  const error = endingErrorLines(lines).map((line) => line.trim()).join(" ");
  return error === "" ? null : { kind: "error", text: clippedError(redacted(error)) };
}

/** The first test `lines` name as failed, read from its line with the line's secrets replaced: a name is no whole line, so a shape of a whole line does not judge it. PURE. */
function redactedTestOf(lines: readonly string[]): NamedTest | null {
  const line = lines.find((each) => testNamedBy(each) !== null);
  return line === undefined ? null : testNamedBy(redacted(line));
}

/**
 * Every test the log names as failed, each once, in the log's order, with their lines' secrets replaced. PURE.
 * @param log the job's log, as the runner printed it
 */
export function failedTestsOf(log: string): readonly NamedTest[] {
  const named = plainLines(log).filter((line) => testNamedBy(line) !== null).flatMap((line) => testNamedBy(redacted(line)) ?? []);
  return new Map(named.map((test) => [test.name, test])).values().toArray();
}

/**
 * The test `line` names as failed, or null. PURE.
 * @param line a plain line of a log
 */
export function testNamedBy(line: string): NamedTest | null {
  const heading = REPORT_HEADING.exec(line)?.[1];
  if (heading !== undefined) return { name: heading, isReport: true };
  const python = pythonTestNamedBy(line);
  if (python !== null) return python;
  const found = FAILED_LINE.exec(line);
  const name = (found?.[1] ?? found?.[2])?.trim();
  return name === undefined || NOT_A_TEST.test(name) ? null : { name: name.replace(DURATION, ""), isReport: false };
}

/** The test `line` names when it is a heading of unittest or a line of pytest's summary, or null. PURE. */
function pythonTestNamedBy(line: string): NamedTest | null {
  const pytest = PYTEST_LINE.exec(line);
  if (pytest !== null) return { name: `${pytest[1]}::${pytest[2]}`, isReport: false, file: pytest[1] };
  const unittest = UNITTEST_LINE.exec(line);
  if (unittest === null) return null;
  const [, name, dotted] = unittest;
  return { name: `${name} (${dotted})`, isReport: false, file: moduleFile(name, dotted) };
}

/** The file of the module of the test `name` in `dotted`: `module.Class.name`, or the `module.Class` an older Python prints. PURE. */
function moduleFile(name: string, dotted: string): string {
  const parts = dotted.split(".");
  return `${parts.slice(0, parts.at(-1) === name ? -2 : -1).join("/")}.py`;
}

/**
 * The lines of the error the job ended on: the last error of a global teardown, else the last `##[error]` line under the nearest line before it that says something; none when the log has neither. PURE.
 * @param lines the log's plain lines
 */
export function endingErrorLines(lines: readonly string[]): readonly string[] {
  const teardown = lines.findLastIndex((line) => TEARDOWN_ERROR.test(line));
  if (teardown !== -1) return teardownLines(lines.slice(teardown, teardown + TEARDOWN_LINES));
  const at = lines.findLastIndex((line) => line.startsWith("##[error]"));
  if (at === -1) return [];
  const before = lines.slice(0, at).findLast(isTelling);
  return before === undefined ? [lines[at]] : [before, lines[at]];
}

/** The error that starts `lines`, without the stack and what follows it. */
function teardownLines(lines: readonly string[]): readonly string[] {
  const end = lines.findIndex((line, at) => at > 0 && isPastError(line));
  return end === -1 ? lines : lines.slice(0, end);
}

/** `text` with every credential in it replaced, as whatever is kept or shown of a job's log has it. PURE. */
export const redacted = (text: string): string => withSecretsReplaced(text, ({ kept, pattern }) => `${kept}[redacted: ${pattern}]`);

const clippedError = (text: string): string => (text.length > ERROR_CHARS ? `${text.slice(0, ERROR_CHARS - 1)}…` : text);
