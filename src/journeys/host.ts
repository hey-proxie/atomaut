/** The machine as the journeys command reads it: git, the test runner and the files. */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { FAULT_VARIABLE, REPORT_VARIABLE } from "./variables.ts";
import type { JourneyHost, TestResult, TestRun } from "./journeys.types.ts";

/** How much of the runner's output is kept when it wrote no report. */
const OUTPUT_KEPT = 2000;

const git = (root: string, ...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

function changedSince(root: string, revision: string, paths: readonly string[]): boolean {
  try {
    return git(root, "diff", "--name-only", revision, "--", ...paths) !== "" || git(root, "ls-files", "--others", "--exclude-standard", "--", ...paths) !== "";
  } catch {
    return true;
  }
}

function read(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function testsAt(path: string): readonly TestResult[] | null {
  const text = read(path);
  return text === null ? null : (JSON.parse(text) as { tests: TestResult[] }).tests;
}

/** Runs `files` with the repository's runner, which is off the network and off the live host, and reads its JSON report. */
function runTests(root: string, files: readonly string[], fault: string | null): TestRun {
  const folder = mkdtempSync(join(tmpdir(), "journeys-"));
  const report = join(folder, "tests.json");
  const env = { ...process.env, [REPORT_VARIABLE]: report };
  delete env[FAULT_VARIABLE];
  if (fault !== null) env[FAULT_VARIABLE] = fault;
  try {
    const { stdout, stderr, error } = spawnSync(join(root, "node_modules", ".bin", "rstest"), ["run", "--config", "scripts/journeys/rstest.config.ts", ...files], { cwd: root, env, encoding: "utf8", maxBuffer: Infinity });
    return { tests: testsAt(report), output: (error?.message ?? `${stdout}${stderr}`).slice(-OUTPUT_KEPT) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The host of the checkout at `root`. */
export const journeyHost = (root: string): JourneyHost => ({
  runTests: (files, fault) => runTests(root, files, fault),
  head: () => ({ revision: git(root, "rev-parse", "HEAD"), dirty: git(root, "status", "--porcelain") !== "" }),
  changedSince: (revision, paths) => changedSince(root, revision, paths),
  now: () => new Date(),
  read,
  write: (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  },
});
