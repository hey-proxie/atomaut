/**
 * The candidate's side of the child process: it reads the recorded args, runs the candidate's `decide`, and writes the orders as JSON.
 */
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { parseShadowRecord } from "../readings/shadow-reads.ts";

/**
 * The candidate's side of the child process: `decide(args)` from the candidate's own module, orders as JSON on stdout.
 * A child, so a candidate that exits non-zero, throws or hangs is an observation and not a crash of the runner.
 * The revive happens HERE and not in `shadowTick`: `args` crosses the process boundary as JSON, which would flatten a revived Map back to `{}`.
 * The parent leaves the tap's `$type` tags as plain objects, so they cross unchanged and `parseShadowRecord` (one reviver) restores them.
 * @param modulePath the candidate's module path
 */
export async function runAsCandidateChild(modulePath: string) {
  const arguments_ = parseShadowRecord(readFileSync(0, "utf8"));
  const { decide } = await import(pathToFileURL(decisionModuleOf(resolve(modulePath))).href);
  process.stdout.write(JSON.stringify(decide(arguments_)));
}

/**
 * The module that exports the candidate's `decide`. A command only starts the module beside it, so importing the command itself would run the gate, live, in place of asking what it decides.
 * A candidate with no such module, an older checkout or a single file, is imported as it is named.
 * @param candidate the candidate's absolute path, a command such as `work-gate.ts` or a module
 */
export function decisionModuleOf(candidate: string): string {
  const started = candidate.replace(/\.ts$/, "-program.ts");
  return existsSync(started) ? started : candidate;
}
