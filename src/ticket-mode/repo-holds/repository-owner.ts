// @ts-check
/**
 * HEY-318: whose a repository is, this board's or another's.
 *
 * A CONNECTION'S `repos` WINS OVER A CLONE HERE. A board may keep a checkout of another board's repository (its tool, HEY-138's Decisions), so asking the clones first would call that repository its own, and its findings
 * would be filed where no run can work them.
 */
import { repositoryOfRemoteUrl } from "../../project/declared-clone.ts";
import { escapeRegExp } from "../../lib/escape-regexp.ts";
import type { ConnectionsRead } from "../remote-access/connections.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.ts";
import { currentSlug } from "../repo-moves/moves.ts";
import type { TicketSettings } from "../settings/settings.ts";
import { movedRepoNamed as movedRepositoryNamed, movedRepoOfRepository as movedRepositoryOfRepository, owningConnection } from "./owning-board.ts";

/** A repository another board owns: what this board calls it, and the `owner/name` to find its board by. The two differ when it moved. */
export type Elsewhere = Readonly<{ repo: string; movedTo: string }>;

/**
 * Whether the repository is found by a name other than its own, which is so once it moved. PURE.
 *
 * @param target the repository and the name its board is found by
 */
export const hasMoved = (target: Elsewhere): boolean => target.repo.toLowerCase() !== target.movedTo.toLowerCase();

/** Whose a repository is: another board's, this board's, or nobody this board knows of. */
export type RepositoryOwner = Readonly<{ kind: "elsewhere"; target: Elsewhere }> | Readonly<{ kind: "own" }> | Readonly<{ kind: "unknown" }>;

/** What says whose a repository is: the holds and the record of moves, the connections file as read, and this board's clones with their origins. */
export type Ownership = Readonly<{ queue: Pick<Queue, "repoHolds" | "repoMoves">; read: ConnectionsRead; clones: TicketSettings["clones"]; origins: OriginReader }>;

/**
 * Whose `repository` is: that of the place a held repository moved to, else of the board whose connection lists it, else this board's when a clone's origin names it, else unknown. A clone whose origin cannot be read
 * names nothing. PURE but for `origins`.
 *
 * @param repository an `owner/name`, or a clone key of this board
 * @param ownership what says whose it is
 */
export function repositoryOwner(repository: string, ownership: Ownership): RepositoryOwner {
  const { queue, read } = ownership;
  const isSlug = repository.includes("/");
  const moved = isSlug ? movedRepositoryOfRepository(queue, repository) : movedRepositoryNamed(queue, repository);
  if (moved !== undefined) return { kind: "elsewhere", target: { repo: moved.repo, movedTo: moved.movedTo } };
  const slug = isSlug ? repository : slugOfClone(repository, ownership);
  if (slug === undefined) return { kind: "unknown" };
  const current = currentSlug(queue.repoMoves, slug);
  const listed = [slug, ...listedRepositories(read)].find((name) => currentSlug(queue.repoMoves, name) === current && owningConnection(name, read) !== undefined);
  if (listed !== undefined) return { kind: "elsewhere", target: { repo: slug, movedTo: listed } };
  return { kind: isCloned(current, ownership) ? "own" : "unknown" };
}

/**
 * Whether the origin of one of this board's clones names the repository now called `current`.
 *
 * @param current the lower-cased `owner/name`
 * @param ownership the clones, their origins and the record of moves
 */
function isCloned(current: string, ownership: Ownership): boolean {
  return Object.keys(ownership.clones).some((key) => {
    const cloned = slugOfClone(key, ownership);
    return cloned !== undefined && currentSlug(ownership.queue.repoMoves, cloned) === current;
  });
}

/**
 * The `owner/name` the clone under `key` is the checkout of, by its origin, or undefined for no such clone or an origin that names none.
 *
 * @param key the clone key
 * @param ownership the clones and their origins
 */
function slugOfClone(key: string, ownership: Ownership): string | undefined {
  const { clones, origins } = ownership;
  if (!Object.hasOwn(clones, key)) return undefined;
  return repositoryOfRemoteUrl(origins(clones[key]) ?? "");
}

/**
 * The repositories the other boards' connections list, as they spell them. PURE.
 *
 * @param read the connections file as read
 */
const listedRepositories = (read: ConnectionsRead): readonly string[] => read.connections.flatMap((connection) => (connection.kind === "local" ? [] : (connection.repos ?? [])));

/**
 * The repositories some connection lists that `text` names by their full `owner/name`, in any case, each once, as the connection spells it. PURE.
 *
 * @param text what may name them
 * @param read the connections file as read
 */
export function namedRepositories(text: string, read: ConnectionsRead): readonly string[] {
  const once = [...new Map(listedRepositories(read).map((repository) => [repository.toLowerCase(), repository])).values()];
  return once.filter((repository) => new RegExp(`(?<![\\w.-])${escapeRegExp(repository)}(?![\\w-]|\\.\\w)`, "i").test(text));
}
