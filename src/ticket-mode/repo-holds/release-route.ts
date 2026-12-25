// @ts-check
/**
 * `POST /api/repo-holds/<repo>/release` (HEY-109): a person clears the board's hold on a repository.
 *
 * THE ROUTE `release_repo` (`mcp/repo-hold-tool.ts`) POSTS. It has no button on the page: the board's managing agent acts through the MCP server, so no new visual design is needed. A repository with no hold is a 404. A `transfer` hold is
 * refused (409) while the clone's origin still names the repository GitHub moved: the next hourly check (`transfer-check.ts`) would hold it again, and a release over a hold that comes straight back would mislead. An `access` hold is refused too (HEY-392): the board asks again by itself. A `push` hold is released as
 * asked: a person who has fixed the account's access knows more than the board, and a push that is refused again holds the repository again.
 */
import { repositoryOfRemoteUrl } from "../../project/declared-clone.ts";
import type { Queue, RepoHold } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.ts";
import { releaseRepository } from "./holds.ts";

/** What the route acts on: the queue, the clones' paths, a reader of their origins (warmed, as `warmOrigins` answers it), a function that wakes the pool, and the queue as the page reads it. */
export type RepoHoldRouteDeps = Readonly<{
  store: { get: () => Queue; set: (next: Queue) => void };
  clones: Readonly<Record<string, string>>;
  origins: () => Promise<OriginReader>;
  wake: () => void;
  view: () => unknown;
}>;

/** The route's own path: the repository is the clone key, which may hold a dot (`.github`). */
const RELEASE = /^\/api\/repo-holds\/([A-Za-z0-9._-]+)\/release$/;

/**
 * The route's answer for `method` and `path`, or undefined when the path is not this route's. A repository the board does not hold is a 404, and a transfer hold the origin still stands behind is a 409.
 *
 * @param deps what the route acts on
 * @param method the request's method
 * @param path the request's path
 */
export async function repoHoldRoute(deps: RepoHoldRouteDeps, method: string, path: string): Promise<[number, unknown] | undefined> {
  const repo = RELEASE.exec(path)?.[1];
  if (method !== "POST" || repo === undefined) return undefined;
  const holds = deps.store.get().repoHolds ?? {};
  const hold = Object.hasOwn(holds, repo) ? holds[repo] : undefined;
  if (hold === undefined) return [404, { error: `${repo} is not held` }];
  const refusal = await refusalOf(deps, repo, hold);
  return refusal === null ? release(deps, repo) : [409, { error: refusal }];
}

/**
 * Why `repo`'s hold may not be released, or null: its clone's origin, read now, still names the moved repository.
 *
 * @param deps what the route acts on
 * @param repo the clone key
 * @param hold the hold on it
 */
async function refusalOf(deps: RepoHoldRouteDeps, repo: string, hold: RepoHold): Promise<string | null> {
  if (hold.kind === "access") return `${repo} is held because this board cannot push to it: the board asks the code host again within the hour and releases it once it can`;
  const clone = deps.clones[repo];
  return clone === undefined ? null : stillMovedWords(repo, hold, (await deps.origins())(clone));
}

/**
 * Release `repo`, wake the pool, and answer the queue as the page reads it.
 *
 * @param deps what the route acts on
 * @param repo the clone key
 */
function release(deps: RepoHoldRouteDeps, repo: string): [number, unknown] {
  deps.store.set(releaseRepository(deps.store.get(), repo));
  deps.wake();
  return [200, deps.view()];
}

/**
 * Why a `transfer` hold may not be released: the clone's origin still names `configured`, which GitHub moved to `movedTo`. Null for a hold of another kind, when the origin cannot be read (nothing then says the hold would come back), and when it names the
 * new repository. PURE.
 *
 * @param repo the clone key
 * @param hold the hold on it
 * @param origin the clone's `origin` URL, or undefined when it cannot be read
 */
export function stillMovedWords(repo: string, hold: RepoHold, origin: string | undefined): string | null {
  const configured = origin === undefined ? undefined : repositoryOfRemoteUrl(origin);
  if (hold.kind !== "transfer" || hold.movedTo === undefined || configured === undefined) return null;
  if (configured.toLowerCase() === hold.movedTo.toLowerCase()) return null;
  return `${repo}'s origin still names ${configured}, which GitHub moved to ${hold.movedTo}: point the clone's origin at it first`;
}
