/**
 * A stage that is a child process: started under a program that times it, its output going to a file.
 */

import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

import { numberIn } from "../../src/lib/values/number-in.ts";
import type { ChildStage, StageResult } from "../check-changed/check-stages.types.ts";
import type { StatusHandler } from "./child-stage.types.ts";

/**
 * The program a child stage runs under: it starts the stage's command, and writes how long that took to file descriptor 3. The run cannot read the time off the child's exit, because its event loop
 * is blocked by an inline stage while the child ends.
 */
const TIMER_PROGRAM = [
  'const { spawn } = require("node:child_process"); const { writeSync } = require("node:fs");',
  "const started = process.hrtime.bigint();",
  'const child = spawn(process.argv[1], process.argv.slice(2), { stdio: ["ignore", "inherit", "inherit"] });',
  'child.on("error", (cause) => { console.error(cause.message); process.exit(127); });',
  'child.on("close", (code, signal) => { writeSync(3, String(Number(process.hrtime.bigint() - started) / 1e6)); process.exit(code ?? (signal === null ? 1 : 128)); });',
].join(" ");

/**
 * Start `stage` writing to `output`.
 * @param stage the child stage
 * @param output the file its output goes to
 * @param scratch the directory for the file that holds its time
 * @returns how it ended
 */
export function startChild(stage: ChildStage, output: string, scratch: string): Promise<StageResult> {
  const timeFile = join(scratch, `${stage.name}.time`);
  const [out, time] = [openSync(output, "w"), openSync(timeFile, "w")];
  const started = performance.now();
  const child = spawn(process.execPath, ["-e", TIMER_PROGRAM, stage.command, ...stage.args], { cwd: stage.cwd, env: stage.env ?? process.env, stdio: ["ignore", out, out, time] });
  closeSync(out);
  closeSync(time);
  return new Promise((resolve) => settleChild(child, (status) => resolve({ name: stage.name, status, ms: timeOf(timeFile) ?? performance.now() - started })));
}

/**
 * Call `done` once with how `child` ended: its exit status, 1 when it was killed, or 1 when it could not start.
 * @param child the child process
 * @param done what to call with the status
 */
function settleChild(child: ChildProcess, done: StatusHandler): void {
  let isSettled = false;
  const settle = (status: number): void => {
    if (!isSettled) done(status);
    isSettled = true;
  };
  child.on("error", () => settle(1));
  child.on("close", (code) => settle(code ?? 1));
}

/**
 * The milliseconds the timer program wrote to `file`.
 * @param file the file descriptor 3 of the timer program wrote to
 * @returns the milliseconds, or null when it wrote none
 */
function timeOf(file: string): number | null {
  const ms = numberIn(readFileSync(file, "utf8"));
  return Number.isFinite(ms) ? ms : null;
}
