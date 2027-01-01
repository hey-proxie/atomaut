/** The catalogue's tests of the board UI (`ui/`), which has a runner of its own and needs its packages, a build and Chromium. PURE: the machine is handed in. */
import type { Journey, Pathed, RunVerdict, TestReport, TestRun, UiMachine } from "./journeys.types.ts";

const UI_FOLDER = "ui/";

export const isUiTest = (file: string): boolean => file.startsWith(UI_FOLDER);

const NOT_INSTALLED = "the UI's packages are not installed: run `pnpm --dir ui install`";
const NO_CHROMIUM = "Chromium is not installed: run `pnpm --dir ui exec playwright-core install chromium`";

/** What matches the UI's tests that `journeys` name and no other: the whole of each title, which is how the runner names a test to a pattern that holds the `>` between its groups. */
export function namePatternOf(journeys: readonly Journey[]): RegExp {
  const titles = journeys.flatMap(({ tests }) => tests.filter(({ file }) => isUiTest(file)).map(({ title }) => title));
  return new RegExp(`^(?:${titles.map((title) => title.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`)).join("|")})$`);
}

/**
 * The run of the UI's test files, each named from the repository's root. Without the packages or Chromium they are skipped with that reason.
 * The page tests read the build and not the source, so the UI is built first: a build left from another revision would prove nothing.
 * @param files the UI's test files
 * @param machine what the machine has, and how it builds and runs the UI
 */
export function uiRunOf(files: readonly string[], machine: UiMachine): TestRun {
  if (!machine.isInstalled) return notRun(files, { state: "skipped", reason: NOT_INSTALLED });
  if (!machine.hasChromium) return notRun(files, { state: "skipped", reason: NO_CHROMIUM });
  const broken = machine.build();
  if (broken !== null) return notRun(files, { state: "failed", reason: `the UI did not build: ${broken}` });
  return fromRoot(files, machine.run(files.map((file) => file.slice(UI_FOLDER.length))));
}

const emptyReport: TestReport = { tests: [], files: [], unhandledErrors: [] };

const notRun = (files: readonly string[], verdict: RunVerdict): TestRun => ({ report: { ...emptyReport, unrun: Object.fromEntries(files.map((file) => [file, verdict])) }, output: "" });

/** The UI runner's `report` of `files`, its paths named from the repository's root; `output` is quoted when there is none. An error no test owns fails the UI's files only, not the journeys the other runner proved. */
function fromRoot(files: readonly string[], { report, output }: TestRun): TestRun {
  if (report === null) return notRun(files, { state: "failed", reason: `the UI's test run wrote no report: ${output}` });
  const [unhandled] = report.unhandledErrors;
  if (unhandled) return notRun(files, { state: "failed", reason: `the UI's test run had an unhandled error: ${unhandled.message}` });
  return { report: { tests: report.tests.map(named), files: report.files.map(named), unhandledErrors: [] }, output };
}

/** The `testPath` of `each` named from the repository's root. */
const named = <T extends Pathed>(each: T): T => ({ ...each, testPath: `${UI_FOLDER}${each.testPath}` });

/** One run made of the `suite`'s and the `ui`'s: with no report from the suite there is none, as before. */
export function mergedRun(suite: TestRun, ui: TestRun): TestRun {
  if (suite.report === null || ui.report === null) return suite;
  const { tests, files, unhandledErrors } = suite.report;
  return { report: { tests: [...tests, ...ui.report.tests], files: [...files, ...ui.report.files], unhandledErrors, unrun: ui.report.unrun }, output: suite.output };
}
