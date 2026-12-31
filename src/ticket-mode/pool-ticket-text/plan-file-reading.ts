/**
 * The synchronous reads of the plan files, for a command of its own (`pr:open`). The board reads them through `plan-files.ts`, which never waits on the disk on its thread, and imports nothing from here (`board-thread-sync-guard.test.ts`).
 */
import { readFileSync, statSync } from "node:fs";

import { isPlanFile, latestPlanOf } from "../plan-claims/current-plan.ts";
import type { PlanCandidate } from "../plan-claims/current-plan.types.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import { planFileUnreadable } from "./plan-files.ts";

/**
 * The current plan among `files`: of those whose title matches `plan` and that are within {@link PLAN_FILE_BYTES}, the one `latestPlanOf` picks. Null when none qualifies. THROWS, naming the file, when a candidate cannot be
 * read: the board then cannot know which is current. It picks as `readCurrentPlan` does (HEY-587).
 * @param files the paths of the files to pick from
 * @param plan the pattern a plan file's title matches
 */
export function currentPlanOf(files: readonly string[], plan: string): string | null {
  return latestPlanOf(files.filter((file) => isPlanFile(file, plan)).map(candidateOf).filter((each) => each !== null));
}

function candidateOf(path: string): PlanCandidate | null {
  try {
    const { size, mtimeMs } = statSync(path);
    return size > PLAN_FILE_BYTES ? null : { path, text: readFileSync(path, "utf8"), writtenAt: mtimeMs };
  } catch (error) {
    throw planFileUnreadable(path, error);
  }
}

/**
 * A plan file's text, or null for one over {@link PLAN_FILE_BYTES}. THROWS, naming the file, for one that cannot be read.
 * @param path the plan file
 */
export const readPlanFile = (path: string): string | null => candidateOf(path)?.text ?? null;

