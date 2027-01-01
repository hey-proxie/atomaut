/**
 * The JSON report of an rstest run, read into one result for each test. PURE.
 */
import type { Reported, ReportFile, TestId, TestResult, TestRun, TestStatus } from "./scoring.types.ts";

/** A test that ran twice under one title counts by its worst result. */
const RANK: Readonly<Record<TestStatus, number>> = { passed: 0, skipped: 1, failed: 2 };
const STATUSES: Readonly<Record<string, TestStatus>> = { pass: "passed", fail: "failed", skip: "skipped", todo: "skipped" };

/** What names one test across runs: its `file` and `title`. */
export const keyOf = ({ file, title }: TestId): string => JSON.stringify([file, title]);

/** The tests the report `text` lists, or null when it is no report. */
export function parseTestReport(text: string): TestRun | null {
  const listed = testsOf(text);
  if (listed === null) return null;
  const results = listed.map((each) => resultOf(each)).filter((result) => result !== null);
  return results.length === listed.length ? worstOfEach(results) : null;
}

function worstOfEach(results: readonly TestResult[]): TestRun {
  const run = new Map<string, TestResult>();
  const worstLast = results.toSorted((a, b) => RANK[a.status] - RANK[b.status]);
  for (const result of worstLast) run.set(keyOf(result), result);
  return run;
}

function testsOf(text: string): readonly Reported[] | null {
  try {
    const { tests } = JSON.parse(text) as ReportFile;
    return Array.isArray(tests) ? tests as Reported[] : null;
  } catch {
    return null;
  }
}

function resultOf(reported: Reported): TestResult | null {
  const { testPath: file, fullName: title, name, status } = reported ?? {};
  const known = STATUSES[String(status)];
  if (typeof file !== "string" || typeof title !== "string" || known === undefined) return null;
  return { file, title, name: typeof name === "string" ? name : title, status: known };
}
