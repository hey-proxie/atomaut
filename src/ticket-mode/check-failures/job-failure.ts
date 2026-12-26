// @ts-check
/**
 * Why a job failed, read from its whole log: the first failed test it names, else the error it ended on. The lane and `pr` both read a log through here. PURE.
 *
 * Only a line in the form of a failure names a test as failed: a file's path in any other line says nothing of how its tests went.
 */
import { redactLeaks, stripAnsi } from "../pane-screen/pane-redact.ts";
import type { JobFailure, NamedTest } from "./job-failure.types.ts";
import { TOKEN_PATTERNS } from "./token-patterns.ts";

/** The most characters of the error a job ended on: enough to reach the file an error of the test run is about. */
const ERROR_CHARS = 500;

/** The most lines of the error of a global teardown that are read. */
const TEARDOWN_LINES = 4;

const TIMESTAMP = /^\u{FEFF}?\d{4}-\d\d-\d\dT[\d:.]+Z ?/u;
const REPORT_HEADING = /^### \[F\d+\] (.+)$/;
/** A TAP `not ok N - name`, or a runner's `FAIL <name>` and its crosses. */
const FAILED_LINE = /^\s*(?:not ok\s+\d+\s+-\s+(.+)|(?:FAIL|✖|✗|×)\s+(.+))$/;
/** What follows a cross or `not ok` without being a failed test: a reporter's heading, a linter's count, a TAP directive. */
const NOT_A_TEST = /^(?:failing tests:$|\d+ problems?\b)|# (?:TODO|SKIP)\b/i;
/** The time a reporter prints after a test's name, which differs from run to run. */
const DURATION = /\s+\(\d+(?:\.\d+)?\s?m?s\)$/;
/** A runner's heading of a failed file, with the count of its tests. */
const FILE_HEADING = /^(\S+\.(?:test|spec)\.[cm]?[jt]sx?) \(\d+\)$/;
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
  const [test] = distinctTests(lines.map(testNamedBy).filter((named) => named !== null).map(({ name }) => name));
  if (test !== undefined) return { kind: "test", text: redacted(test) };
  const error = endingErrorLines(lines).map((line) => line.trim()).join(" ");
  return error === "" ? null : { kind: "error", text: clippedError(redacted(error)) };
}

/**
 * The test `line` names as failed, or null. PURE.
 * @param line a plain line of a log
 */
export function testNamedBy(line: string): NamedTest | null {
  const heading = REPORT_HEADING.exec(line)?.[1];
  if (heading !== undefined) return { name: heading, isReport: true };
  const found = FAILED_LINE.exec(line);
  const name = (found?.[1] ?? found?.[2])?.trim();
  return name === undefined || NOT_A_TEST.test(name) ? null : { name: name.replace(DURATION, ""), isReport: false };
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

/**
 * `names` without those that another of them says in full: a file's heading (`src/a.test.ts (2)`) or a test's own name beside its `file > group > test`, as a runner prints both for one failure. PURE.
 * @param names the failed tests' names, in the log's order
 */
export function distinctTests(names: readonly string[]): string[] {
  return names.filter((name) => {
    const file = FILE_HEADING.exec(name)?.[1];
    return names.every((other) => !other.endsWith(` > ${name}`) && (file === undefined || !other.startsWith(`${file} > `)));
  });
}

const redacted = (text: string): string => redactLeaks(text, TOKEN_PATTERNS).text;

const clippedError = (text: string): string => (text.length > ERROR_CHARS ? `${text.slice(0, ERROR_CHARS - 1)}…` : text);
