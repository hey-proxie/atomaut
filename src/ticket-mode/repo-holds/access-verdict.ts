// @ts-check
/**
 * HEY-392: what becomes of a queued run the board holds because it cannot push where it works: moved to the board that owns the repository, or kept here and told why.
 *
 * One judgement for both readers: `away-moves.ts` acts on it, and `moved-signals.ts` says it. No sentence here proposes giving this board more access.
 */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import type { AccessVerdict, Told, Unpushable } from "./access-verdict.types.ts";
import { heldName, isExemptFromHolds, reposOfEntry } from "./holds.ts";
import { owningConnection, startedWorkOf } from "./owning-board.ts";
import { repositoryOwner } from "./repository-owner.ts";

/**
 * The repositories of a queued run the board cannot push to; none for a run no hold stops.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
export function unpushableOf(entry: Entry, queue: Pick<Queue, "repoHolds">): readonly Unpushable[] {
  if (entry.phase !== "queued" || isExemptFromHolds(entry)) return [];
  const holds = queue.repoHolds ?? {};
  return reposOfEntry(entry)
    .filter((repository) => Object.hasOwn(holds, repository) && holds[repository].kind === "access")
    .map((repository) => ({ repo: repository, hold: holds[repository], name: heldName(repository, holds[repository]) }));
}

/**
 * Whether `entry`, held for `held`, is moved, and to whom; else what a person is told to do.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 * @param told the repositories it cannot push to, at least one
 * @param told.held those repositories
 * @param told.facts what the judgement rests on
 */
export function accessVerdict(entry: Entry, queue: Pick<Queue, "repoHolds" | "repoMoves">, { held, facts }: Told): AccessVerdict {
  const { key } = entry.ticket;
  const names = [...new Set(held.map(({ name }) => name))];
  if (facts.unconfirmed.has(key)) return { act: `look on the board that owns ${names.join(", ")} for a ticket filed from ${key} before moving it again: a send got no answer, or a server error` };
  if (held.some(isArchived)) return { act: archivedAct(key, held.filter(isArchived)) };
  const owners = [...new Set(names.map((name) => ownerOf(name, queue, facts.read)))];
  if (held.length < reposOfEntry(entry).length || owners.length > 1) return { act: `not moved: it also works where this board can push, or in repositories of different boards; this board cannot push to ${names.join(", ")}: split the ticket or plan it again` };
  const [owner] = owners;
  if (owner === undefined) return { act: `this board has no push access to ${names.join(", ")} and knows no board that owns it: add it to the repos of the owning board's connection in connections.json${facts.read.refusal === null ? "" : ` (${facts.read.refusal})`}, or file the ticket there by hand` };
  const kept = workKept(entry, names[0], facts.openPulls(key));
  return kept === undefined ? { move: { name: names[0], owner } } : { act: kept };
}

/** Whether the code host says the repository is archived, by the `hold` it is under. PURE. */
const isArchived = ({ hold }: Unpushable): boolean => hold.archived !== undefined;

/**
 * What is done here about a run of an archived repository (HEY-705): no board can push there, so it is never moved. PURE.
 *
 * @param key the run's ticket key
 * @param archived the archived repositories it works in, at least one
 */
function archivedAct(key: string, archived: readonly Unpushable[]): string {
  const names = [...new Set(archived.map(({ name }) => name))].join(", ");
  const clones = [...new Set(archived.map(({ repo }) => repo).filter((repository) => !repository.includes("/")))];
  const removal = clones.length === 0 ? "" : `, or take ${clones.join(", ")} out of clones in the host file`;
  return `not moved: no board can push to ${names}, which is archived: unarchive it, or cancel ${key} or plan it again without it${removal}`;
}

/**
 * The connection that owns `name`, by the same rules a move by hand goes by.
 *
 * @param name the `owner/name`
 * @param queue the queue holding the repositories and the record of moves
 * @param read the connections file as read
 */
function ownerOf(name: string, queue: Pick<Queue, "repoHolds" | "repoMoves">, read: ConnectionsRead): string | undefined {
  const owner = repositoryOwner(name, { queue, read, clones: {}, origins: () => undefined });
  return owner.kind === "elsewhere" ? owningConnection(owner.target.movedTo, read)?.name : undefined;
}

/**
 * Why a run that only one board can take is kept here all the same: work that a move would leave behind.
 *
 * @param entry the run
 * @param name the repository it cannot push to
 * @param openPulls the open pull requests the code host named for it
 */
function workKept(entry: Entry, name: string, openPulls: string | undefined): string | undefined {
  const { key } = entry.ticket;
  const work = startedWorkOf(entry) ?? (openPulls === undefined ? undefined : `an open pull request (${openPulls})`);
  if (work !== undefined) return `not moved: it has ${work}; finish or close that by hand, then file the ticket on the board that owns ${name}`;
  if (entry.repos.length === 0) return undefined;
  return `not moved: an earlier run made a worktree of ${entry.repos.join(", ")}; check it for commits, then move_ticket(key: "${key}", repo: "${name}", confirm: true)`;
}
