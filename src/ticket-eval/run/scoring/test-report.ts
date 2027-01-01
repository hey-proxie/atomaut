/**
 * The JSON report of an rstest run, read into one result for each test. PURE.
 */
import { errorLine } from "./error-line.ts";
import type { Reported, ReportedFile, ReportFile, TestId, TestResult, TestRun, TestStatus } from "./scoring.types.ts";

/** A test that ran twice under one title counts by its worst result. */
const RANK: Readonly<Record<TestStatus, number>> = { passed: 0, skipped: 1, failed: 2 };
const STATUSES: Readonly<Record<string, TestStatus>> = { pass: "passed", fail: "failed", skip: "skipped", todo: "skipped" };

/** What names one test across runs: its `file` and `title`. */
export const keyOf = ({ file, title }: TestId): string => JSON.stringify([file, title]);

/** The tests and files the report `text` lists, or null when it is no report. */
export function parseTestReport(text: string): TestRun | null {
  const report = reportIn(text);
  if (report === null || !Array.isArray(report.tests)) return null;
  const listed = report.tests as readonly Reported[];
  const results = listed.map((each) => resultOf(each)).filter((result) => result !== null);
  return results.length === listed.length ? worstOfEach([...results, ...wholeResults(report)]) : null;
}

function reportIn(text: string): ReportFile | null {
  try {
    return JSON.parse(text) as ReportFile | null;
  } catch {
    return null;
  }
}

/** Each of the report's `files` as a whole, and the run itself as the file "": it passed when it has no `unhandledErrors`. */
function wholeResults({ files, unhandledErrors }: ReportFile): TestResult[] {
  const listed = Array.isArray(files) ? files as readonly ReportedFile[] : [];
  const isClean = !Array.isArray(unhandledErrors) || unhandledErrors.length === 0;
  const run = { ...whole("", isClean ? "passed" : "failed"), ...keptError(unhandledErrors) };
  return [run, ...listed.map(({ testPath, status, errors }) => ({ ...whole(String(testPath), STATUSES[String(status)] ?? "failed"), ...keptError(errors) }))];
}

function keptError(errors: unknown): Pick<TestResult, "error"> {
  const error = errorLine(errors);
  return error === undefined ? {} : { error };
}

const whole = (file: string, status: TestStatus): TestResult => ({ file, title: "", name: "", status });

function worstOfEach(results: readonly TestResult[]): TestRun {
  const run = new Map<string, TestResult>();
  const worstLast = results.toSorted((a, b) => RANK[a.status] - RANK[b.status]);
  for (const result of worstLast) run.set(keyOf(result), result);
  return run;
}

function resultOf(reported: unknown): TestResult | null {
  if (typeof reported !== "object" || reported === null) return null;
  const { testPath: file, fullName: title, name, status, errors } = reported as Reported;
  const known = STATUSES[String(status)];
  if (typeof file !== "string" || typeof title !== "string" || known === undefined) return null;
  return { file, title, name: typeof name === "string" ? name : title, status: known, ...keptError(errors) };
}
