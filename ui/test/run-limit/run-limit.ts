/**
 * The total time limit of a `ui:test` run: a reporter that, at the limit, prints what the run was waiting for and ends it (HEY-278).
 *
 * EACH TEST HAS A LIMIT, AND THEIR SUM HAD NONE: a run in which almost every page test waited out its own 30 seconds took 28 minutes, and nothing said what the pages waited for.
 */
import type { Reporter, TestCaseInfo, TestFileInfo, TestFileResult, TestResult } from "@rstest/core";

import { descendantsOf } from "../../../src/suite-slots/suite-slot-record.ts";
import type { Environment } from "./run-limit.types.ts";
import { RunProgress, spanOf } from "./run-progress.ts";

/** About three times what the step takes on `main` (a median of 183 s), and far enough under the `ui` job's own limit that the summary is in the log after a slow setup too (`src/packaging/ci-workflow/ci-job-limits.test.ts`). */
const CI_LIMIT_MS = 600_000;

/**
 * The limit's reporter, when `environment` is CI's or sets `UI_TEST_LIMIT_MS`. A local run has none: it shares the host at low priority, and `MAX_HOLD_MS` (`src/suite-slots/suite-slots.ts`) ends it.
 * @param environment the environment variables the run is made with
 */
export function runLimitReporters(environment: Environment): Reporter[] {
  const limitMs = limitOf(environment);
  return limitMs === null ? [] : [new RunLimitReporter(limitMs)];
}

/**
 * The limit `environment` asks for in milliseconds, or null for none.
 * @param environment the environment variables the run is made with
 */
export function limitOf(environment: Environment): number | null {
  if (environment.UI_TEST_LIMIT_MS) return positiveMs(environment.UI_TEST_LIMIT_MS);
  return environment.CI && environment.CI !== "false" ? CI_LIMIT_MS : null;
}

function positiveMs(text: string): number {
  const ms = Number(text);
  if (!Number.isSafeInteger(ms) || ms <= 0) throw new Error(`UI_TEST_LIMIT_MS is ${JSON.stringify(text)}, not a whole number of milliseconds above 0`);
  return ms;
}

/** Ends the run `limitMs` after it is made. The timer covers the build before the first test and the teardown after the last, and does not itself keep the run alive. */
class RunLimitReporter implements Reporter {
  readonly #progress = new RunProgress();

  constructor(limitMs: number) {
    setTimeout(() => this.#stop(limitMs), limitMs).unref();
  }

  onTestFileStart(file: TestFileInfo): void {
    this.#progress.fileStarted(file, Date.now());
  }

  onTestFileResult(result: TestFileResult): void {
    this.#progress.fileEnded(result);
  }

  onTestCaseStart(test: TestCaseInfo): void {
    this.#progress.testStarted(test, Date.now());
  }

  onTestCaseResult(result: TestResult): void {
    this.#progress.testEnded(result);
  }

  #stop(limitMs: number): void {
    const text = `\nui:test ran for its limit of ${spanOf(limitMs)} and was stopped: ${this.#progress.summary(Date.now())}\n`;
    process.stderr.write(text, endRun);
  }
}

/** Exits red, first ending what this process started: a worker stuck in a test outlives its parent, and so does the browser it opened. */
function endRun(): void {
  for (const pid of descendantsOf(process.pid)) killIfAlive(pid);
  process.exit(1);
}

function killIfAlive(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}
