/** One run of some test files (HEY-441): the suite's runner under the slow-core config, on one core beside a busy process for the slow run, and what it wrote of each file. */
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReportedFile, RunReadings, RunRequest } from "./run.types.ts";

const CONFIG = fileURLToPath(new URL("./rstest.config.ts", import.meta.url));
const COUNTS = join(".rstest", "spawn-counts.json");
/** A loop that never yields, and ends by itself should this process die before it ends the loop. */
const BUSY = "const parent = process.ppid; for (let turn = 0; ; turn += 1) if (turn % 1e7 === 0 && process.ppid !== parent) break;";

/**
 * Runs the files of `request` and reads each one's result and count of started programs.
 * @param request where and how to run
 */
export async function runFiles(request: RunRequest): Promise<RunReadings> {
  const scratch = mkdtempSync(join(tmpdir(), "slow-core-"));
  const busy = request.mode === "slow" ? spawn("taskset", ["-c", String(request.core), process.execPath, "-e", BUSY], { stdio: "ignore" }) : undefined;
  try {
    return await readRun(request, join(scratch, "report.json"));
  } finally {
    busy?.kill("SIGKILL");
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function readRun(request: RunRequest, report: string): Promise<RunReadings> {
  rmSync(join(request.root, COUNTS), { force: true });
  const isInTime = await finishesInTime(startRunner(request, report), request.deadline);
  return isInTime ? readingsOf(request, report) : null;
}

/** The runner of `files` in `root`, run as `mode` says, on `core` for the slow run, writing to `report`; in a process group of its own, so that ending it ends what it started. */
function startRunner({ root, mode, files, core }: RunRequest, report: string): ChildProcess {
  const runner = [join(root, "node_modules", ".bin", "rstest"), "run", "--config", CONFIG, ...files];
  const [program, ...argv] = mode === "slow" ? ["taskset", "-c", String(core), ...runner] : runner;
  const environment = { ...process.env, ATOMAUT_SPAWN_LIMIT: "1", SLOW_CORE_ROOT: root, SLOW_CORE_REPORT: report, SLOW_CORE_LATE_END: mode === "late" ? "1" : "0" };
  return spawn(program!, argv, { cwd: root, env: environment, stdio: "inherit", detached: true });
}

async function finishesInTime(runner: ChildProcess, deadline: number): Promise<boolean> {
  let isInTime = true;
  const timer = setTimeout(() => {
    isInTime = false;
    process.kill(-runner.pid!, "SIGKILL");
  }, Math.max(0, deadline - Date.now()));
  await once(runner, "exit");
  clearTimeout(timer);
  return isInTime;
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
