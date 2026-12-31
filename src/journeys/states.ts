/** What state each journey is in, from the run's real results and the earlier ones. PURE. */
import type { CatalogueTest, Evidence, Journey, JourneyResult, TestResult, TestRun, Verification } from "./journeys.types.ts";

type Verdict = Pick<JourneyResult, "state" | "reason">;

const SHORT = 9;

const namedIn = ({ tests }: TestRun, { file, title }: CatalogueTest): readonly TestResult[] => (tests ?? []).filter((result) => result.testPath === file && result.fullName === title);

/** Why `test` does not count as passed in `run`, as a failure or a skip; null when it passed. */
function verdictOfTest(run: TestRun, test: CatalogueTest): Verdict | null {
  const results = namedIn(run, test);
  const failed = results.find((result) => result.status === "fail");
  if (failed !== undefined) return { state: "failed", reason: `${test.file}: "${test.title}" failed: ${failed.errors?.[0]?.message.split("\n")[0] ?? "no message"}` };
  if (results.length === 0) return { state: "failed", reason: `${test.file}: no result for "${test.title}"` };
  return results.every((result) => result.status === "pass") ? null : { state: "skipped", reason: `${test.file}: the test runner skipped "${test.title}"` };
}

/** The verdict of a journey whose tests were just run: a failure outranks a skip, and only every test passing is a pass. */
function verdictOfRun(journey: Journey, run: TestRun): Verdict {
  if (run.tests === null) return { state: "failed", reason: `the test run wrote no report: ${run.output}` };
  const verdicts = journey.tests.flatMap((test) => verdictOfTest(run, test) ?? []);
  return verdicts.find(({ state }) => state === "failed") ?? verdicts[0] ?? { state: "passed", reason: "" };
}

/** Why an earlier pass no longer proves the journey at `now`; null when it still does. */
function staleReason(journey: Journey, passed: Verification, { now, changedSince }: Evidence): string | null {
  const at = passed.revision.slice(0, SHORT);
  if (passed.dirty) return `it last passed at ${at} with uncommitted changes, which no revision holds`;
  if (passed.revision !== now.revision || now.dirty) return changedSince(passed.revision, journey.paths) ? `a path it depends on changed since it passed at ${at}` : null;
  return null;
}

/** The verdict of a journey whose tests were not run this time. */
function verdictOfEarlier(journey: Journey, evidence: Evidence): Verdict {
  const { previous } = evidence;
  if (previous?.isFailing === true) return { state: "unverified", reason: "it failed at the last run of its tests, and they were not run this time" };
  if (previous?.lastVerified === null || previous === undefined) return { state: "unverified", reason: "no result: its tests were not run this time and no earlier run passed" };
  const stale = staleReason(journey, previous.lastVerified, evidence);
  return stale === null ? { state: "passed", reason: "not run this time; no path it depends on changed since it passed" } : { state: "stale", reason: stale };
}

/**
 * One journey's result. A pass records `now` as last verified; anything else keeps the earlier record.
 * @param journey the journey of the catalogue
 * @param evidence the run's results and the earlier ones
 */
export function resultOf(journey: Journey, evidence: Evidence): JourneyResult {
  const { run, previous, now, isFaulted } = evidence;
  const earlier = { id: journey.id, lastVerified: previous?.lastVerified ?? null, isFaulted };
  if (journey.tests.length === 0) return { ...earlier, state: "unverified", reason: "no test is linked", isRunNow: false, isFailing: false };
  if (run === null) return { ...earlier, ...verdictOfEarlier(journey, evidence), isRunNow: false, isFailing: previous?.isFailing ?? false };
  const verdict = verdictOfRun(journey, run);
  const isPassed = verdict.state === "passed";
  const isFailing = verdict.state === "failed" || (!isPassed && (previous?.isFailing ?? false));
  return { ...earlier, ...verdict, lastVerified: isPassed ? now : earlier.lastVerified, isRunNow: true, isFailing };
}
