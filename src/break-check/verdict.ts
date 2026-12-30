/** What a run of the tests with a fault says beside the run without it. PURE. */
import type { TestReport } from "./index.types.ts";
import type { Observed, StatusPredicate, Verdict } from "./index/verdict.types.ts";

/** The tests of `report` by how each ended; null is a run that wrote no report. */
export function observedOf(report: TestReport | null): Observed {
  const tests = report?.tests ?? [];
  const ending = (isEnding: StatusPredicate): Set<string> =>
    new Set(tests.filter(({ status }) => isEnding(status)).map(({ testPath, fullName }) => `${testPath} > ${fullName}`));
  return {
    passed: ending((status) => status === "pass"),
    failed: ending((status) => status === "fail"),
    skipped: ending((status) => status !== "pass" && status !== "fail"),
    ran: tests.length,
  };
}

/**
 * Only a test that passed without the fault and fails with it is a catch: a test that is skipped is not one, and a test that did not report at all says nothing.
 * @param unbroken the run without the fault
 * @param faulty the run with it
 */
export function verdictOf(unbroken: Observed, faulty: Observed): Verdict {
  const passed = [...unbroken.passed];
  if (passed.length === 0) return { kind: "blind", isSkipped: unbroken.skipped.size > 0 };
  if (passed.some((test) => faulty.failed.has(test))) return { kind: "caught" };
  if (faulty.ran === 0) return { kind: "not-run", why: "the run failed before any test started" };
  const isSilent = passed.some((test) => !faulty.passed.has(test) && !faulty.skipped.has(test));
  if (isSilent) return { kind: "not-run", why: "a test file did not load" };
  return { kind: "passed", isSkipped: passed.some((test) => faulty.skipped.has(test)) };
}
