// @ts-check
/**
 * The lessons a worker or planner brief carries for its repositories.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { briefLessons } from "../../retro/lessons-brief.ts";
import type { RepositoryLessons } from "../../retro/lessons-brief.types.ts";

/**
 * The lessons a worker or planner brief carries for `repos` (A11-432): each one's lessons file, read now so a person's edit or delete on the board is in it, and none while `tickets.lessons` is off.
 * A file that cannot be read is said on the board's log and left out.
 * @param settings The machine's settings.
 * @param settings.settings The machine's settings.
 */
export function lessonsFor({ settings }: PoolContext, repos: readonly (string | null)[]): RepositoryLessons[] {
  if (settings.lessons !== true) return [];
  return briefLessons({ stateDir: settings.stateDir, repos: repos.filter((repository): repository is string => repository !== null), log: (line) => process.stderr.write(`ticket:serve: ${line}\n`) });
}
