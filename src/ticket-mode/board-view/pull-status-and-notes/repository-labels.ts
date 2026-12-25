/** The repository of a pull request's URL, and the repository a run's row names. */
import { parsePull } from "../pull-url.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import { repositoryOf } from "../waits-on.ts";

/**
 * The repository a GitHub pull request is in, or null for a URL that is not one.
 * @param url the pull request's URL
 */
export const repositoryOfPull = (url: string): string | null => parsePull(url)?.repo ?? null;

/**
 * The repository a run's row names: the repositories it has made worktrees in, else the one it is planned for, saying whether its planner named it or its
 * project did; else the worker chooses one, which a queued run with no repository says. PURE.
 * @param entry the run
 */
export function repositoryLabel(entry: ViewEntry): string {
  if (entry.repos !== undefined && entry.repos.length > 0) return entry.repos.join(", ");
  const planned = repositoryOf(entry);
  if (planned !== null) return `${planned} (${entry.plannedRepo ? "planned" : "from its project"})`;
  return entry.phase === "queued" ? "the worker chooses the repo" : "choosing a repo";
}
