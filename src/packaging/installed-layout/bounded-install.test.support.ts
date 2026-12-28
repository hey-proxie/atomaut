/**
 * One program run under a time limit, so that a `pnpm add` the limit stopped says so, and is told apart from one that failed (HEY-362).
 */
import { spawnSync } from "node:child_process";

import type { BoundedRun, BoundedRunResult } from "./bounded-install.test.support.types.ts";

/**
 * Runs `program` and kills it with `SIGKILL` at the limit, so a program that ignores `SIGTERM` cannot outlive it.
 * `report` is what a failed assertion shows: for a stopped run it starts `<name> was stopped after N s`, then the output the program had printed.
 * @param given what to run
 * @param given.name what the report calls the run
 * @param given.program the program
 * @param given.args its arguments
 * @param given.cwd where it runs
 * @param given.env its environment
 * @param given.limitMs how long it may take
 */
export function runBounded({ name, program, args, cwd, env, limitMs }: BoundedRun): BoundedRunResult {
  const run = spawnSync(program, args, { cwd, env, encoding: "utf8", timeout: limitMs, killSignal: "SIGKILL" });
  const isStopped = (run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  const headline = isStopped ? `${name} was stopped after ${limitMs / 1000} s` : run.error?.message;
  const stderr = run.stderr ?? "";
  const report = [headline, run.stdout, stderr].filter(Boolean).join("\n");
  return { status: run.status, stopped: isStopped, stderr, report };
}
