/**
 * MANY RUNS OF A SHELL SCRIPT FROM ONE PROGRAM. A script that answers one question per start (the `gh` wrapper, the review door) is still started once
 * per question, by one driver `sh`, and the test reads each run's status and streams afterwards. So a table of 20 inputs costs the suite one program.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** One run: the program and its arguments (`argv`), where it runs (`cwd`), its whole environment (`env`), and what it reads on stdin (`input`). */
export type Call = { argv: string[]; cwd: string; env: NodeJS.ProcessEnv; input?: string };
/** What one run did. A run ended by a signal reads as 128 plus its number, as the shell says it. */
export type Ran = { status: number; stdout: string; stderr: string };

/** How many lanes run at once. */
const LANES_AT_ONCE = 8;

/**
 * Runs the calls one after another.
 * @param calls the runs, in order
 */
export const runInOrder = (calls: Call[]): Ran[] => runLanes([calls])[0]!;

/**
 * Runs every lane's calls in order, lanes side by side, and answers what each did, in the shape given.
 * @param lanes calls that share nothing go in separate lanes
 */
export function runLanes(lanes: Call[][]): Ran[][] {
  const dir = mkdtempSync(join(tmpdir(), "shell-batch-"));
  try {
    return driven(lanes, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Writes the driver of `lanes` into `dir`, runs it, and reads back what it kept there.
 * @param lanes the calls of each lane
 * @param dir where the driver and the results go
 */
function driven(lanes: Call[][], dir: string): Ran[][] {
  const script = join(dir, "driver.sh");
  writeFileSync(script, driverOf(lanes, dir));
  const run = spawnSync("sh", [script], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`the driver of the shell runs failed (${run.status}): ${run.stderr}`);
  return lanes.map((calls, lane) => calls.map((_, place) => ranAt(resultAt(dir, lane, place))));
}

/** Where the results of the call at `place` in `lane` go, under `dir`. */
const resultAt = (dir: string, lane: number, place: number): string => join(dir, `${lane}-${place}`);

/**
 * The driver: each lane in order, the lanes side by side.
 * @param lanes the calls of each lane
 * @param dir where the results go
 */
function driverOf(lanes: Call[][], dir: string): string {
  const blocks = lanes.map((calls, lane) => ["{ :", ...calls.map((call, place) => lineOf(call, resultAt(dir, lane, place))), "} &"].join("\n"));
  return [...blocks.map((block, lane) => ((lane + 1) % LANES_AT_ONCE === 0 ? `${block}\nwait` : block)), "wait", ""].join("\n");
}

const quoted = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * The driver's line for one call: the run in a subshell, with exactly the environment given, its streams and status kept under `at`.
 * @param call the run
 * @param at the path its three result files start with
 */
function lineOf(call: Call, at: string): string {
  const { argv, cwd, env, input = "" } = call;
  const vars = Object.entries(env).flatMap(([name, value]) => (value === undefined ? [] : [quoted(`${name}=${value}`)]));
  const command = ["env", "-i", ...vars, ...argv.map(quoted)].join(" ");
  return `(cd ${quoted(cwd)} && printf %s ${quoted(input)} | ${command} > ${quoted(`${at}.out`)} 2> ${quoted(`${at}.err`)}; echo $? > ${quoted(`${at}.status`)})`;
}

function ranAt(at: string): Ran {
  const read = (suffix: string) => readFileSync(`${at}.${suffix}`, "utf8");
  return { status: Number(read("status")), stdout: read("out"), stderr: read("err") };
}
