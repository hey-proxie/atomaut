// @ts-check
/**
 * HEY-392: a clone whose `origin` redirects is named, with the new name. A read through the old name works and a push does not, so nothing else notices until a run's push is refused.
 */
import { readOrNull } from "../../../lib/unreadable.ts";
import type { CurrentName } from "../../../plugins/contracts/code-host/repository-access.types.ts";
import { repositoryOfRemoteUrl } from "../../../project/declared-clone.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { rateLimitedRow, warned } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import type { CloneOrigin } from "./origin-rows.types.ts";

/**
 * One warning for each clone whose origin names a repository the code host now calls something else. A name that could not be read gives no row, but for a rate limit, which its row says (HEY-75). There is no automatic repair: whether this board works the repository is a person's to say.
 *
 * @param settings the host file's ticket settings, or null when there are none
 * @param dependencies the reader of the clones' origins and of a repository's current name
 */
export async function originChecks(settings: TicketSettings | null, dependencies: Pick<DoctorDependencies, "cloneRemotes" | "currentRepositoryName">): Promise<Check[]> {
  if (settings === null || dependencies.cloneRemotes === undefined) return [];
  const remote = await dependencies.cloneRemotes(settings.clones);
  const rows = await Promise.all(Object.entries(settings.clones).map(([key, path]) => originCheck({ key, path, origin: remote(path) }, dependencies)));
  return rows.filter((row): row is Check => row !== null);
}

/**
 * The warning for one clone, or null when its origin is current or nothing says.
 *
 * @param clone the clone's key, path and `origin` address
 * @param dependencies the reader of a repository's current name
 */
async function originCheck(clone: Readonly<CloneOrigin>, dependencies: Pick<DoctorDependencies, "currentRepositoryName">): Promise<Check | null> {
  const { key, path, origin } = clone;
  const configured = origin === undefined ? undefined : repositoryOfRemoteUrl(origin);
  if (origin === undefined || configured === undefined) return null;
  const current = await currentNameOrNull(dependencies.currentRepositoryName, configured);
  if (typeof current === "object" && current !== null) return rateLimitedRow(`origin of ${key}`, `rate limited, retry after ${current.rateLimitedUntil}`);
  if (typeof current !== "string" || current.toLowerCase() === configured.toLowerCase()) return null;
  return warned(`origin of ${key}`, `the origin of ${path} names ${configured}, which is now ${current}`,
    `if this board works that repository, run \`git -C ${path} remote set-url origin ${origin.replace(configured, () => current)}\`; else remove the clone from the host file`);
}

/**
 * A repository's current name, or null when it cannot be read.
 *
 * @param currentRepositoryName the reader of a repository's current name, when there is one
 * @param configured the repository name the clone's origin names
 */
async function currentNameOrNull(currentRepositoryName: DoctorDependencies["currentRepositoryName"], configured: string): Promise<CurrentName | null> {
  try {
    return readOrNull(await currentRepositoryName?.(configured)) ?? null;
  } catch {
    return null;
  }
}
