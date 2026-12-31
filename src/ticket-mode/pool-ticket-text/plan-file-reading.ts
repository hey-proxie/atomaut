/**
 * The synchronous reads of the plan files, for a command of its own (`pr:open`) and, until HEY-631's second step, the first pass after a start (`currentPlanText`). The board reads them through `plan-files.ts`, which never waits on the disk
 * on its thread.
 */
import type { Dirent } from "node:fs";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { isPlanFile, latestPlanOf } from "../plan-claims/current-plan.ts";
import type { PlanCandidate } from "../plan-claims/current-plan.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { planFileUnreadable, planFolderUnreadable } from "./plan-files.ts";

/**
 * The text of the current plan (`currentPlanOf`) among the files `planFiles` downloaded for ticket `key`, or null when this machine names no plan, no plan folder is there, or no file in it is a plan within its size. Reads
 * the folder and downloads nothing. THROWS, naming the file, when a plan file or the folder cannot be read: a plan the board cannot read is not a ticket with no plan, and a caller that must not mistake the two lets it through.
 * @param context the pool's context
 * @param key the ticket's key
 */
export function currentPlanText(context: PoolContext, key: string): string | null {
  const { settings } = context;
  if (settings.plan === null) return null;
  const directory = join(ticketDirectory(settings, key), "paths");
  const current = currentPlanOf((planNamesIn(directory) ?? []).map((name) => join(directory, name)), settings.plan);
  return current === null ? null : readPlanFile(current);
}

function planNamesIn(directory: string): string[] | null {
  try {
    return entriesIn(directory).map(({ name }) => name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw planFolderUnreadable(error);
  }
}

const entriesIn = (directory: string): Dirent[] => readdirSync(directory, { withFileTypes: true });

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

