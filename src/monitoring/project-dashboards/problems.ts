/**
 * The record of what the last refresh could not install (HEY-534), in the store's folder. The update writes it and the board, another process, reads it for its Health lane.
 * @module
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { putDashboard } from "./dashboard-files.ts";
import { PROBLEMS_FILE, problemsIn } from "./problem-record.ts";
import type { Problem, Trouble } from "./project-dashboards.types.ts";

/**
 * Records `troubles` in the store's folder `folder`, whole, and only when that changes the record. A file that stays in trouble keeps the time it was first found so.
 * @param folder the store's folder
 * @param troubles what could not be installed
 * @param at now, in ms
 */
export function recordProblems(folder: string, troubles: readonly Trouble[], at: number): void {
  const path = join(folder, PROBLEMS_FILE);
  const before = existsSync(path) ? readFileSync(path, "utf8") : null;
  const earlier = new Map(earlierProblems(before).map((problem) => [keyOf(problem), problem.since]));
  const problems = troubles.map((trouble) => ({ ...trouble, since: earlier.get(keyOf(trouble)) ?? at }));
  const text = `${JSON.stringify(problems, null, 2)}\n`;
  if (text !== before) putDashboard(path, text);
}

const keyOf = ({ repository, file }: Trouble): string => `${repository} ${file}`;

/** The problems of the record `text` the refresh is about to replace. One that cannot be read holds none, so that the refresh mends it. */
function earlierProblems(text: string | null): Problem[] {
  try {
    return problemsIn(text);
  } catch {
    return [];
  }
}
