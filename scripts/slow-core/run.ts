/** One run of some test files (HEY-441): the suite's runner under the slow-core config, on one core beside a busy process for the slow run, and what it wrote of each file. */
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { present } from "../../src/lib/present.ts";
import type { Forget, Prepared, ReportedFile, RunReadings, RunRequest } from "./run.types.ts";

const CONFIG = fileURLToPath(new URL("rstest.config.ts", import.meta.url));
const COUNTS = join(".rstest", "spawn-counts.json");
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const INTERRUPTED = 130;
/** A loop that never yields, and ends by itself should this process die before it ends the loop. */
const BUSY = "const parent = process.ppid; for (let turn = 0; ; turn += 1) if (turn % 1e7 === 0 && process.ppid !== parent) break;";

/**
 * Runs the files of `request` and reads each one's result and count of started programs.
 * @param request where and how to run
 */
export async function runFiles(request: RunRequest): Promise<RunReadings> {
  const { report, tidy } = prepare(request);
  try {
    return await readRun(request, report);
  } finally {
    tidy();
  }
}

/** A directory for the report and, when `mode` is slow, the busy process on `core`; `tidy` removes both, and runs too when an interrupt ends this process. */
function prepare({ mode, core }: RunRequest): Prepared {
  const scratch = mkdtempSync(join(tmpdir(), "slow-core-"));
  const busy = mode === "slow" ? spawn("taskset", ["-c", String(core), process.execPath, "-e", BUSY], { stdio: "ignore" }) : undefined;
  const tidy = (): void => {
    process.off("exit", tidy);
    busy?.kill("SIGKILL");
    rmSync(scratch, { recursive: true, force: true });
  };
  process.once("exit", tidy);
  return { report: join(scratch, "report.json"), tidy };
}

async function readRun(request: RunRequest, report: string): Promise<RunReadings> {
  rmSync(join(request.root, COUNTS), { force: true });
  const isInTime = await finishesInTime(startRunner(request, report), request.deadline);
  return isInTime ? readingsOf(request, report) : "ended at the deadline";
}

/** The runner of `files` in `root`, run as `mode` says, on `core` for the slow run, writing to `report`; in a process group of its own, so that ending it ends what it started. */
function startRunner({ root, mode, files, core }: RunRequest, report: string): ChildProcess {
  const runner = [join(root, "node_modules", ".bin", "rstest"), "run", "--config", CONFIG, ...files];
  const [program, ...argv] = mode === "slow" ? ["taskset", "-c", String(core), ...runner] : runner;
  const environment = { ...process.env, ATOMAUT_SPAWN_LIMIT: "1", SLOW_CORE_ROOT: root, SLOW_CORE_REPORT: report, SLOW_CORE_LATE_END: mode === "late" ? "1" : "0" };
  return spawn(program, argv, { cwd: root, env: environment, stdio: "inherit", detached: true });
}

async function finishesInTime(runner: ChildProcess, deadline: number): Promise<boolean> {
  let isInTime = true;
  const timer = setTimeout(() => {
    isInTime = false;
    endGroup(runner);
  }, Math.max(0, deadline - Date.now()));
  const forget = endWithThisProcess(runner);
  await once(runner, "exit");
  forget();
  clearTimeout(timer);
  return isInTime;
}

/** The `runner` has a group of its own, which does not get the signal a terminal or a cancelled job sends this process, so it is passed on; the returned function stops passing it. */
function endWithThisProcess(runner: ChildProcess): Forget {
  const interrupted = (): void => {
    endGroup(runner);
    process.exit(INTERRUPTED);
  };
  for (const signal of STOP_SIGNALS) process.once(signal, interrupted);
  return () => {
    for (const signal of STOP_SIGNALS) process.off(signal, interrupted);
  };
}

function endGroup(runner: ChildProcess): void {
  if (runner.exitCode === null && runner.signalCode === null) process.kill(-present(runner.pid, "the process id of the running test runner"), "SIGKILL");
}

/** The result of each of `files` from `report` and its count from the counts file under `root`, never from the exit code, which the spawn limit also turns red. */
function readingsOf({ root, files }: RunRequest, report: string): RunReadings {
  const results = (readJson(report)?.files ?? []) as ReportedFile[];
  const passed = new Map(results.map(({ testPath, status }) => [testPath, status !== "fail"]));
  const counts = readJson(join(root, COUNTS)) ?? {};
  return new Map(files.map((file) => [file, { passed: passed.get(file), programs: counts[file] as number | undefined }]));
}

function readJson(path: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error(`${path} cannot be read: ${(error as Error).message}`);
    return undefined;
  }
}
