// @ts-check
/**
 * HEY-392: a clone whose `origin` redirects is named, with the new name. A read through the old name works and a push does not, so nothing else notices until a run's push is refused.
 */
import { repositoryOfRemoteUrl } from "../../../project/declared-clone.ts";
import type { TicketSettings } from "../../../ticket-mode/settings/settings.ts";
import type { DoctorDeps } from "../doctor-deps.ts";
import { type Check, warned } from "./check-row.ts";

/**
 * One warning for each clone whose origin names a repository the code host now calls something else. A name that could not be read gives no row, but for a rate limit, which its row says (HEY-75). There is no automatic repair: whether this board works the repository is a person's to say.
 *
 * @param settings the host file's ticket settings, or null when there are none
 * @param deps the reader of the clones' origins and of a repository's current name
 */
export async function originChecks(settings: TicketSettings | null, deps: Pick<DoctorDeps, "cloneRemotes" | "currentRepositoryName">): Promise<Check[]> {
  if (settings === null || deps.cloneRemotes === undefined) return [];
  const remote = await deps.cloneRemotes(settings.clones);
  const rows = await Promise.all(Object.entries(settings.clones).map(([key, path]) => originCheck({ key, path, origin: remote(path) }, deps)));
  return rows.flatMap((row) => row ?? []);
}

/**
 * The warning for one clone, or null when its origin is current or nothing says.
 *
 * @param clone the clone's key, path and `origin` address
 * @param deps the reader of a repository's current name
 */
async function originCheck(clone: Readonly<{ key: string; path: string; origin: string | undefined }>, deps: Pick<DoctorDeps, "currentRepositoryName">): Promise<Check | null> {
  const { key, path, origin } = clone;
  const configured = origin === undefined ? undefined : repositoryOfRemoteUrl(origin);
  if (origin === undefined || configured === undefined) return null;
  const current = await deps.currentRepositoryName?.(configured).catch(() => null);
  if (typeof current === "object" && current !== null) return warned(`origin of ${key}`, `could not check: rate limited, retry after ${current.rateLimitedUntil}`, "run `atomaut doctor` again after that time");
  if (typeof current !== "string" || current.toLowerCase() === configured.toLowerCase()) return null;
  return warned(`origin of ${key}`, `the origin of ${path} names ${configured}, which is now ${current}`,
    `if this board works that repository, run \`git -C ${path} remote set-url origin ${origin.replace(configured, current)}\`; else remove the clone from the host file`);
}
