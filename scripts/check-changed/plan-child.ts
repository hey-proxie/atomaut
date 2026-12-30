/**
 * The plan of a run, made by the planner in a process of its own and read back from its stdout.
 */

import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

import type { CheckPlan } from "../check-plan.types.ts";
import type { PlanOptions } from "./arguments.types.ts";

/**
 * The script that makes the plan, in a process of its own (`check-plan.ts` says why). Its path is assembled with `join`: the test selection follows that, so a change to the planner selects this file's tests, and
 * `readImportsOf` does not, so the test of what this process loads does not count the planner.
 */
const PLANNER = join(import.meta.dirname, "..", "check-plan.ts");

/** A plan is about 1 MB of JSON, which is where `spawnSync` stops a child unless told otherwise. */
const PLAN_MAX_BYTES = 64 * 1024 * 1024;

/** The plan for the change in the checkout at `root`, made by {@link PLANNER} with the caller's environment: since `base` when one is named, and reusing no pass when `fresh`. */
export function planInChild(root: string, { base, fresh }: PlanOptions): CheckPlan {
  const arguments_ = [...process.execArgv, PLANNER, root, ...(base === undefined ? [] : [`--base=${base}`]), ...(fresh === true ? ["--fresh"] : [])];
  return readPlan(spawnSync(process.execPath, arguments_, { encoding: "utf8", maxBuffer: PLAN_MAX_BYTES }));
}

/**
 * The plan the `planner` process wrote, after passing on what it said on stderr. One that did not end well, or wrote no plan, fails the run here, before any stage: planning in this process instead would bring the
 * memory back without a word.
 * @param planner how the process ended and what it wrote
 */
export function readPlan(planner: Pick<SpawnSyncReturns<string>, "status" | "signal" | "error" | "stdout" | "stderr">): CheckPlan {
  const { status, signal, error, stdout, stderr } = planner;
  if (error !== undefined) throw new Error(`check:changed could not plan: ${error.message}\n${stderr ?? ""}`, { cause: error });
  if (status !== 0) throw new Error(`check:changed could not plan: ${signal === null ? `exit ${status}` : `ended by ${signal}`}\n${stderr}`);
  process.stderr.write(stderr);
  return parsePlan(stdout, stderr);
}

/** The plan in `stdout`; a text that is none throws, with what the planner said on `stderr`. */
function parsePlan(stdout: string, stderr: string): CheckPlan {
  try {
    return JSON.parse(stdout) as CheckPlan;
  } catch (error) {
    throw new Error(`check:changed could not plan: the planner wrote no plan it can read\n${stderr}`, { cause: error });
  }
}
