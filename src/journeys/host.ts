/** The machine as the journeys command reads it: git, the test runner and the files. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { JOURNEY_FAULT_ENV, JOURNEY_REPORT_ENV } from "./journey-environment.ts";
import type { JourneyHost, RunnerAsk, TestReport, TestRun } from "./journeys.types.ts";

/** How much of the runner's output is kept when it wrote no report. */
const OUTPUT_KEPT = 2000;

/** The host of the checkout at `root`. */
export const journeyHost = (root: string): JourneyHost => ({
  runTests: (files, fault) => runTests(root, files, fault),
  head: () => ({ revision: git(root, ["rev-parse", "HEAD"]), dirty: git(root, ["status", "--porcelain"]) !== "" }),
  changedSince: (revision, paths) => isChangedSince(root, revision, paths),
  now: () => new Date(),
  read: textAt,
  defaultOut: join(root, "node_modules", ".cache", "journeys"),
  write: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
});

/** Runs `files` with the runner of `root`, which is off the network and off the live host, breaking `fault`'s journey, and reads its JSON report. */
function runTests(root: string, files: readonly string[], fault: string | null): TestRun {
  const folder = mkdtempSync(join(tmpdir(), "journeys-"));
  try {
    return runInto(root, files, { reportPath: join(folder, "tests.json"), fault });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function runInto(root: string, files: readonly string[], ask: RunnerAsk): TestRun {
  const arguments_ = ["run", "--config", "scripts/journeys/rstest.config.ts", ...files];
  const { stdout, stderr, error } = spawnSync(join(root, "node_modules", ".bin", "rstest"), arguments_, { cwd: root, env: runnerEnvironment(ask), encoding: "utf8", maxBuffer: Number.MAX_SAFE_INTEGER });
  const report = textAt(ask.reportPath);
  return { report: report === null ? null : (JSON.parse(report) as TestReport), output: (error?.message ?? `${stdout}${stderr}`).slice(-OUTPUT_KEPT) };
}

/** This process's environment with `reportPath`, and `fault` only when this run asks for one. */
function runnerEnvironment({ reportPath, fault }: RunnerAsk): NodeJS.ProcessEnv {
  return { ...process.env, [JOURNEY_REPORT_ENV]: reportPath, [JOURNEY_FAULT_ENV]: fault ?? "" };
}

/** Whether one of `paths` of `root` changed since `revision`, or a new file is under one; true when git cannot say. */
function isChangedSince(root: string, revision: string, paths: readonly string[]): boolean {
  try {
    return git(root, ["diff", "--name-only", revision, "--", ...paths]) !== "" || git(root, ["ls-files", "--others", "--exclude-standard", "--", ...paths]) !== "";
  } catch {
    return true;
  }
}

const git = (root: string, arguments_: readonly string[]): string => execFileSync("git", arguments_, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8", stdio: "pipe" }).trim();

/** The text of `path`, or null when there is no such file. */
function textAt(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
