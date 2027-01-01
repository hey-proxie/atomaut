/** What state each journey is in, from the run's real results and the earlier ones. PURE. */
import type { CatalogueTest, Evidence, Journey, JourneyResult, RunVerdict, TestReport, Verdict, Verification } from "./journeys.types.ts";

const SHORT = 9;

const namesOf = ({ tests }: Journey): string[] => tests.map(({ file, title }) => `${file}: ${title}`);

/**
 * One journey's result. Only a pass without a deliberate fault records this revision as last verified, and a faulted run leaves the last run's outcome as it was.
 * @param journey the journey of the catalogue
 * @param evidence the run's results and the earlier ones
 */
export function journeyResultOf(journey: Journey, evidence: Evidence): JourneyResult {
  const { previous, now, isFaulted } = evidence;
  const kept = { id: journey.id, lastVerified: previous?.lastVerified ?? null, lastRun: previous?.lastRun ?? null, isFaulted };
  if (journey.tests.length === 0) return { ...kept, state: "unverified", reason: "no test is linked", isRunNow: false };
  if (evidence.run === null) return { ...kept, ...verdictOfEarlier(journey, evidence), isRunNow: false };
  const verdict = verdictOfRun(journey, evidence.run.report, evidence.run.output);
  if (isFaulted) return { ...kept, ...verdict, isRunNow: true };
  const isPassed = verdict.state === "passed";
  return { ...kept, ...verdict, lastVerified: isPassed ? { ...now, tests: namesOf(journey) } : kept.lastVerified, lastRun: verdict.state, isRunNow: true };
}

/** The verdict of a `journey` whose tests were not run this time, from the `evidence` of earlier runs. */
function verdictOfEarlier(journey: Journey, evidence: Evidence): Verdict {
  const lastRun = evidence.previous?.lastRun;
  if (lastRun === "failed" || lastRun === "skipped") return { state: "unverified", reason: `its tests were not run this time, and the last run of them ${lastRun === "failed" ? "failed" : "skipped one"}` };
  const passed = evidence.previous?.lastVerified;
  if (!passed) return { state: "unverified", reason: "no result: its tests were not run this time and no earlier run passed" };
  const stale = staleReason(journey, passed, evidence);
  return stale === null ? { state: "passed", reason: "not run this time; nothing it depends on changed since it passed" } : { state: "stale", reason: stale };
}

/**
 * Why an earlier pass no longer proves the journey; null when it still does.
 * @param journey the journey of the catalogue
 * @param passed the pass on record
 * @param evidence the checkout now, and what changed since a revision
 * @param evidence.now the checkout now
 * @param evidence.changedSince whether paths changed since a revision
 */
function staleReason(journey: Journey, passed: Verification, { now, changedSince }: Evidence): string | null {
  const at = passed.revision.slice(0, SHORT);
  if (passed.dirty) return `it last passed at ${at} with uncommitted changes, which no revision holds`;
  if (namesOf(journey).join("\n") !== passed.tests.join("\n")) return `its tests changed since it passed at ${at}`;
  if (passed.revision === now.revision && !now.dirty) return null;
  const depended = [...journey.paths, ...journey.tests.map(({ file }) => file)];
  return changedSince(passed.revision, depended) ? `a path it depends on changed since it passed at ${at}` : null;
}

/**
 * The verdict of a journey whose tests were just run: a failure outranks a skip, and only every test passing is a pass.
 * @param journey the journey of the catalogue
 * @param report the runner's report, if it wrote one
 * @param output the end of the runner's output
 */
function verdictOfRun(journey: Journey, report: TestReport | null, output: string): RunVerdict {
  if (report === null) return { state: "failed", reason: `the test run wrote no report: ${output}` };
  const [unhandled] = report.unhandledErrors;
  if (unhandled) return { state: "failed", reason: `the test run had an unhandled error: ${firstLine(unhandled.message)}` };
  const verdicts = journey.tests.flatMap((test) => verdictOfTest(report, test) ?? []);
  return verdicts.find(({ state }) => state === "failed") ?? verdicts[0] ?? { state: "passed", reason: "" };
}

const firstLine = (message: string): string => message.split("\n", 1).join("");

/** Why the test of `file` and `title` does not count as passed in `report`, as a failure or a skip; null when it passed. */
function verdictOfTest(report: TestReport, { file, title }: CatalogueTest): RunVerdict | null {
  const unrun = report.unrun?.[file];
  if (unrun) return { state: unrun.state, reason: `${file}: ${firstLine(unrun.reason)}` };
  const results = report.tests.filter(({ testPath, fullName }) => testPath === file && fullName === title);
  const failed = results.find(({ status }) => status === "fail");
  if (failed) return { state: "failed", reason: `${file}: "${title}" failed: ${firstLine(failed.errors?.[0]?.message ?? "no message")}` };
  if (results.length === 0) return { state: "failed", reason: `${file}: no result for "${title}"` };
  if (isFailedOutsideItsTests(report, file)) return { state: "failed", reason: `${file} failed outside its tests, in a hook or while it loaded` };
  return results.every(({ status }) => status === "pass") ? null : { state: "skipped", reason: `${file}: the test runner skipped "${title}"` };
}

const isFailedOutsideItsTests = ({ files, tests }: TestReport, file: string): boolean =>
  files.some(({ testPath, status }) => testPath === file && status === "fail") && tests.every(({ testPath, status }) => testPath !== file || status !== "fail");
