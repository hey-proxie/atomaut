// @ts-check
/**
 * `POST /api/repo-holds/<repo>/release` (HEY-109): a person clears the board's hold on a repository.
 *
 * THE ROUTE `release_repo` (`mcp/host-tools/repository-hold-tool.ts`) POSTS. It has no button on the page: the board's managing agent acts through the MCP server, so no new visual design is needed. A repository with no hold is a 404. A `transfer` hold is
 * refused (409) while the clone's origin still names the repository GitHub moved: the next hourly check (`transfer-check.ts`) would hold it again, and a release over a hold that comes straight back would mislead. An `access` hold is refused too (HEY-392): the board asks again by itself. A `push` hold is released as
 * asked: a person who has fixed the account's access knows more than the board, and a push that is refused again holds the repository again.
 * A repository that is no longer in the host file's `clones`, read at the request, is released whatever its hold (HEY-705): the board no longer has it.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { repositoryOfRemoteUrl } from "../../project/declared-clone.ts";
import type { RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { releaseRepository } from "./holds.ts";
import { readCloneKeys } from "./live-clones.ts";
import type { RepositoryHoldRouteDependencies } from "./release-route.types.ts";

/** The route's own path: the repository is the clone key, which may hold a dot (`.github`). */
const RELEASE = /^\/api\/repo-holds\/([A-Za-z0-9._-]+)\/release$/;

/**
 * The route's answer for `method` and `path`, or undefined when the path is not this route's. A repository the board does not hold is a 404, and a transfer hold the origin still stands behind is a 409.
 *
 * @param dependencies what the route acts on
 * @param method the request's method
 * @param path the request's path
 */
export async function repositoryHoldRoute(dependencies: RepositoryHoldRouteDependencies, method: string, path: string): Promise<[number, unknown] | undefined> {
  const repository = RELEASE.exec(path)?.[1];
  if (method !== "POST" || repository === undefined) return undefined;
  const holds = dependencies.store.get().repoHolds ?? {};
  const hold = Object.hasOwn(holds, repository) ? holds[repository] : undefined;
  if (hold === undefined) return [404, { error: `${repository} is not held` }];
  const refusal = (await isRemoved(dependencies.hostFile, repository)) ? null : await refusalOf(dependencies, repository, hold);
  return refusal === null ? release(dependencies, repository) : [409, { error: refusal }];
}

/**
 * Whether the host file, read now, no longer lists `repository` in its clones (HEY-705). A file that cannot say lists it still.
 *
 * @param hostFile the file that declares this machine's clones
 * @param repository the clone key
 */
async function isRemoved(hostFile: string, repository: string): Promise<boolean> {
  const read = await attemptAsync(() => readCloneKeys(hostFile));
  return read.ok && !read.value.has(repository);
}

/**
 * Why `repo`'s hold may not be released, or null: its clone's origin, read now, still names the moved repository.
 *
 * @param dependencies what the route acts on
 * @param repository the clone key
 * @param hold the hold on it
 */
async function refusalOf(dependencies: RepositoryHoldRouteDependencies, repository: string, hold: RepositoryHold): Promise<string | null> {
  if (hold.kind === "access") return `${repository} is held because this board cannot push to it: the board asks the code host again within the hour and releases it once it can`;
  const clone = dependencies.clones[repository];
  return clone === undefined ? null : stillMovedWords(repository, hold, (await dependencies.origins())(clone));
}

/**
 * Release `repo`, wake the pool, and answer the queue as the page reads it.
 *
 * @param dependencies what the route acts on
 * @param repository the clone key
 */
function release(dependencies: RepositoryHoldRouteDependencies, repository: string): [number, unknown] {
  dependencies.store.set(releaseRepository(dependencies.store.get(), repository));
  dependencies.wake();
  return [200, dependencies.view()];
}

/**
 * Why a `transfer` hold may not be released: the clone's origin still names `configured`, which GitHub moved to `movedTo`. Null for a hold of another kind, when the origin cannot be read (nothing then says the hold would come back), and when it names the
 * new repository. PURE.
 *
 * @param repository the clone key
 * @param hold the hold on it
 * @param origin the clone's `origin` URL, or undefined when it cannot be read
 */
export function stillMovedWords(repository: string, hold: RepositoryHold, origin: string | undefined): string | null {
  const configured = origin === undefined ? undefined : repositoryOfRemoteUrl(origin);
  if (configured === undefined || hold.kind !== "transfer" || hold.movedTo === undefined) return null;
  return configured.toLowerCase() === hold.movedTo.toLowerCase() ? null : `${repository}'s origin still names ${configured}, which GitHub moved to ${hold.movedTo}: point the clone's origin at it first`;
}
