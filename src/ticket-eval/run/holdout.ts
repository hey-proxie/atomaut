/**
 * Every use of the holdout set is written down with the hypothesis it tested, so a report can say how worn the set is.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { HoldoutUse } from "./holdout.types.ts";

const logOf = (stateDirectory: string): string => join(stateDirectory, "evals", "holdout-uses.jsonl");

/** How often the holdout set has been used on the host of `stateDirectory`. */
export function holdoutUses(stateDirectory: string): number {
  const log = logOf(stateDirectory);
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0;
}

/**
 * Writes down one use, before its first trial.
 * @param stateDirectory the board's state directory
 * @param use what is tested on which cases
 */
export function logHoldoutUse(stateDirectory: string, use: HoldoutUse): void {
  mkdirSync(dirname(logOf(stateDirectory)), { recursive: true, mode: 0o700 });
  appendFileSync(logOf(stateDirectory), `${JSON.stringify(use)}\n`, { mode: 0o600 });
}
