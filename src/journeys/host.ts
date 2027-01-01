/** The machine as the journeys command reads it: git, the test runner and the files. */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { chromium } from "playwright-core";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { JOURNEY_FAULT_ENV, JOURNEY_REPORT_ENV } from "./journey-environment.ts";
import type { Checkout, JourneyHost, Runner, RunnerAsk, TestReport, TestRun, UiMachine } from "./journeys.types.ts";
import { isUiTest, mergedRun, uiRunOf } from "./ui-tests.ts";

/** How much of the runner's output is kept when it wrote no report. */
const OUTPUT_KEPT = 2000;

/** The host of the checkout at `root`, whose page tests drive the Chromium at `chromiumPath`. */
export const journeyHost = (root: string, chromiumPath: string = chromium.executablePath()): JourneyHost => ({
  runTests: (files, fault) => runTests({ root, chromiumPath }, files, fault),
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

/** Runs `files` of the `checkout`, each with the runner of its package, which is off the network and off the live host, breaking `fault`'s journey, and reads the JSON reports. */
function runTests(checkout: Checkout, files: readonly string[], fault: string | null): TestRun {
  const { root } = checkout;
  const suite = files.filter((file) => !isUiTest(file));
  const ui = files.filter(isUiTest);
  const suiteRun = suite.length === 0 ? NOTHING_RUN : runWith({ cwd: root, config: "scripts/journeys/rstest.config.ts" }, suite, fault);
  return ui.length === 0 ? suiteRun : mergedRun(suiteRun, uiRunOf(ui, uiMachine(checkout, fault)));
}

const NOTHING_RUN: TestRun = { report: { tests: [], files: [], unhandledErrors: [] }, output: "" };

/** The machine as the UI's tests need it: the packages of the checkout at `root`, the Chromium at `chromiumPath`, its build, and its runner with `fault`. */
function uiMachine({ root, chromiumPath }: Checkout, fault: string | null): UiMachine {
  const cwd = join(root, "ui");
  const binary = (name: string): string => join(cwd, "node_modules", ".bin", name);
  return {
    isInstalled: existsSync(binary("rstest")) && existsSync(binary("astro")),
    hasChromium: existsSync(chromiumPath),
    build: () => buildFailure(binary("astro"), cwd),
    run: (files) => runWith({ cwd, config: "journeys.rstest.config.ts" }, files, fault),
  };
}

/** Builds the UI in `cwd` with `astro`: the end of its output when it fails, else null. */
function buildFailure(astro: string, cwd: string): string | null {
  const { status, stdout, stderr, error } = spawnSync(astro, ["build"], { cwd, env: offlineEnvironment(), encoding: "utf8", maxBuffer: Number.MAX_SAFE_INTEGER });
  return status === 0 ? null : outputEnd(error, `${stdout}${stderr}`);
}

function runWith(runner: Runner, files: readonly string[], fault: string | null): TestRun {
  const folder = mkdtempSync(join(tmpdir(), "journeys-"));
  try {
    return runInto(runner, files, { reportPath: join(folder, "tests.json"), fault });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function runInto({ cwd, config }: Runner, files: readonly string[], ask: RunnerAsk): TestRun {
  const arguments_ = ["run", "--config", config, ...files];
  const { stdout, stderr, error } = spawnSync(join(cwd, "node_modules", ".bin", "rstest"), arguments_, { cwd, env: runnerEnvironment(ask), encoding: "utf8", maxBuffer: Number.MAX_SAFE_INTEGER });
  const report = textAt(ask.reportPath);
  return { report: report === null ? null : (JSON.parse(report) as TestReport), output: outputEnd(error, `${stdout}${stderr}`) };
}

const outputEnd = (error: Error | undefined, output: string): string => (error?.message ?? output).slice(-OUTPUT_KEPT);

/** This process's environment, with Astro's telemetry off: it would reach the network. */
const offlineEnvironment = (): NodeJS.ProcessEnv => ({ ...process.env, ASTRO_TELEMETRY_DISABLED: "1" });

/** The offline environment with `reportPath`, and `fault` only when this run asks for one. */
function runnerEnvironment({ reportPath, fault }: RunnerAsk): NodeJS.ProcessEnv {
  return { ...offlineEnvironment(), [JOURNEY_REPORT_ENV]: reportPath, [JOURNEY_FAULT_ENV]: fault ?? "" };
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
