// @ts-check
/**
 * What the board has read of the repository a run's project names: the repository, that it names none, or nothing yet. PURE.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

/**
 * The fields a run holds once its project was read.
 * @param repository the repository the project names, or null when it names none
 */
export const projectRepositoryFields = (repository: string | null): Pick<Entry, "projectRepo" | "hasNoProjectRepo"> => (repository === null ? { hasNoProjectRepo: true } : { projectRepo: repository });

/**
 * `entry` with what was now read of its project in place of what it held.
 * @param entry the run
 * @param repository the repository the project names, or null when it names none
 */
export function withProjectRepository(entry: Entry, repository: string | null): Entry {
  return { ...withoutKeys(entry, "projectRepo", "hasNoProjectRepo"), ...projectRepositoryFields(repository) };
}

/**
 * Whether the run's project has been read, whatever it names.
 * @param entry the run, when it is known
 */
export const isProjectRepositoryRead = (entry: Entry | undefined): boolean => entry?.projectRepo !== undefined || entry?.hasNoProjectRepo === true;
