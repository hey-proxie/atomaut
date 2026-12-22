/** What a `ui:test` run is doing right now, kept from the reporter's events, and the summary printed when the run is stopped at its limit. */
import { relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { TestCaseInfo, TestFileInfo, TestFileResult, TestResult } from "@rstest/core";
import { UI_ROOT } from "../site.ts";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

type InFile = Pick<TestFileInfo, "testPath" | "project">;
type RunningTest = Readonly<{ name: string; file: string; since: number }>;
type FailureGroup = { count: number; readonly example: string };

/** The files and tests that have started and not ended, and the failures so far. */
export class RunProgress {
  readonly #files = new Map<string, number>();
  readonly #tests = new Map<string, RunningTest>();
  readonly #failures = new Map<string, FailureGroup>();
  #passed = 0;
  #failed = 0;

  fileStarted(file: InFile, now: number): void {
    this.#files.set(fileOf(file), now);
  }

  /** Takes the file of `result` off the running ones, and counts its own errors, which belong to no test: a module that does not load, say. */
  fileEnded(result: TestFileResult): void {
    this.#files.delete(fileOf(result));
    if (result.errors?.length) this.#recordFailure(result, fileOf(result));
  }

  testStarted(test: TestCaseInfo, now: number): void {
    this.#tests.set(test.testId, { name: titleOf(test), file: fileOf(test), since: now });
  }

  testEnded(result: TestResult): void {
    this.#tests.delete(result.testId);
    if (result.status === "pass") this.#passed += 1;
    if (result.status !== "fail") return;
    this.#failed += 1;
    this.#recordFailure(result, `${titleOf(result)} (${fileOf(result)})`);
  }

  /** What was still running at `now`, and the failures grouped by the first line of their message, most frequent first. */
  summary(now: number): string {
    return [`${this.#passed} tests passed, ${this.#failed} failed`, ...this.#runningLines(now), ...this.#failureLines()].join("\n");
  }

  #recordFailure(result: TestResult, example: string): void {
    const message = firstLine(result.errors?.[0]?.message);
    const group = this.#failures.get(message);
    if (group) group.count += 1;
    else this.#failures.set(message, { count: 1, example });
  }

  #runningLines(now: number): string[] {
    const tests = [...this.#tests.values()];
    const busy = new Set(tests.map((test) => test.file));
    const idle = [...this.#files].filter(([file]) => !busy.has(file));
    const lines = [
      ...tests.map((test) => `  ${test.name} (${test.file}), for ${spanOf(now - test.since)}`),
      ...idle.map(([file, since]) => `  ${file}, in none of its tests, for ${spanOf(now - since)}`),
    ];
    return lines.length > 0 ? ["Still running:", ...lines] : ["No test file was running."];
  }

  #failureLines(): string[] {
    if (this.#failures.size === 0) return [];
    const groups = [...this.#failures].sort(([, one], [, other]) => other.count - one.count);
    return ["Failures, by message:", ...groups.map(([message, { count, example }]) => `  ${count} × ${message}, e.g. ${example}`)];
  }
}

/** The path of `file` under `ui/`, with its project: two projects may hold the same file. */
const fileOf = (file: InFile): string => `[${file.project}] ${relative(UI_ROOT, file.testPath)}`;

const titleOf = ({ parentNames = [], name }: Pick<TestResult, "parentNames" | "name">): string => [...parentNames, name].filter(Boolean).join(" > ");

const firstLine = (message = ""): string => stripVTControlCharacters(message).trim().split("\n", 1)[0] || "(no message)";

/** `ms` as it is read in a log: `4m 12s`, or `12s` under a minute. */
export function spanOf(ms: number): string {
  const seconds = Math.round(ms / MS_PER_SECOND);
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return minutes > 0 ? `${minutes}m ${seconds % SECONDS_PER_MINUTE}s` : `${seconds}s`;
}
