// @ts-check
/** The ticket filed on the board that owns its repository, before anything is changed here. */

import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Priority } from "../../../plugins/contracts/tracker-records.ts";
import { PRIORITIES } from "../../../plugins/contracts/tracker-records.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { whoOf } from "../../board-routes/tracker-write-route/request-checks.ts";
import { firstLine } from "../../decisions/decision-route.ts";
import { nameOf } from "../../pool/pool-answer.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { ConnectionsRead } from "../../remote-access/connections.types.ts";
import type { Refiled } from "../move-record.types.ts";
import type { Asked, MoveRouteDependencies } from "../move-route.types.ts";
import { fileOnOwningBoard, hasMaybeFiled,movedRepositoryOf, ownerWanted, owningConnection } from "../owning-board.ts";
import type { OwnerAnswer } from "../owning-board.types.ts";
import { namedRepositories, repositoryOwner } from "../repository-owner.ts";
import type { Elsewhere } from "../repository-owner.types.ts";
import { dropUnconfirmed,noteUnconfirmed } from "../unconfirmed-moves.ts";
import type { Copy, OwnerSend,Refused, Told } from "./file-copy.types.ts";
import { keepRecord } from "./move-progress.ts";
import { BOARD,whyMoved } from "./move-words.ts";

/** The state types of a ticket that is closed already, as the tracker names them. */
const CLOSED_TYPES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * File the ticket on the board that owns its repository, once the ticket is read, the repository is settled and a connection names that board. Nothing has changed here when it is refused.
 * The tracker must call the ticket exactly `key`: the queue's runs are found by the exact key, so another spelling of it would pass every check on the run.
 *
 * @param asked the move under way, with no ticket filed yet
 * @param entry the ticket's run, when it has one
 */
export async function fileCopy(asked: Asked, entry: Entry | undefined): Promise<Refiled | Refused> {
  const ticket = await movableTicketOf(asked.deps.source, asked.key, entry);
  if ("error" in ticket) return ticket;
  if (ticket.key !== asked.key) return { status: 409, error: `the tracker calls ${asked.key} ${ticket.key}: nothing was moved; call again with ${ticket.key}` };
  const read = asked.deps.owning.read();
  const target = targetOf(asked, { entry, ticket, read });
  if ("error" in target) return target;
  const owner = owningConnection(target.movedTo, read);
  if (owner === undefined) return { status: 409, error: `${target.repo} moved to ${target.movedTo}: nothing was moved; ${ownerWanted(target.movedTo, read.refusal)}` };
  return sendCopy(asked, { target, ticket, board: owner.name });
}

/**
 * The repository the ticket is moved for: the one the call names, else where its run's transferred repository moved, else the one repository of a connection that the ticket's title and description name.
 *
 * @param asked the move under way
 * @param told the run, the ticket and the connections
 */
function targetOf(asked: Asked, told: Told): Elsewhere | Refused {
  const { deps, key, body } = asked;
  const { entry, ticket, read } = told;
  const queue = deps.store.get();
  if (typeof body.repo === "string") return otherBoardsOf(body.repo, queue, read);
  const moved = entry === undefined ? undefined : movedRepositoryOf(entry, queue);
  if (moved !== undefined) return { repo: moved.repo, movedTo: moved.movedTo };
  const named = namedRepositories(`${ticket.title}\n${ticket.description}`, read);
  if (named.length === 1) return otherBoardsOf(named[0], queue, read);
  const found = named.length === 0 ? "no repository that a connection lists" : `more than one repository that a connection lists (${named.join(", ")})`;
  return { status: 409, error: `${key}'s title and description name ${found}: nothing was moved; call again with repo (owner/name)` };
}

/**
 * The repository `slug` as another board's, or why it is not one. No clone is asked: an unlisted repository is this board's or nobody's, and either way there is no board to move to.
 *
 * @param slug the `owner/name`
 * @param queue the queue holding the repositories and the record of moves
 * @param read the connections file as read
 */
function otherBoardsOf(slug: string, queue: Queue, read: ConnectionsRead): Elsewhere | Refused {
  const owner = repositoryOwner(slug, { queue, read, clones: {}, origins: () => undefined });
  return owner.kind === "elsewhere" ? owner.target : { status: 409, error: `no connection lists ${slug}: nothing was moved; ${ownerWanted(slug, read.refusal)}` };
}

/**
 * The ticket `key` when it is read and still open, or why it cannot be moved. A closed one may have been moved by hand already, and would be filed twice.
 *
 * @param source the tracker
 * @param key the ticket's key
 * @param entry its run, when it has one
 */
async function movableTicketOf(source: TicketSource, key: string, entry: Entry | undefined): Promise<Ticket | Refused> {
  const ticket = await ticketOf(source, key);
  if ("error" in ticket || !CLOSED_TYPES.has(ticket.statusType ?? "")) return ticket;
  const then = entry === undefined ? "" : "; take its run off the board";
  return { status: 409, error: `${key} is closed already (${ticket.status}): nothing was moved${then}` };
}

/**
 * The ticket `key` as the tracker holds it now, or why it cannot be read.
 *
 * @param source the tracker
 * @param key the ticket's key
 */
async function ticketOf(source: TicketSource, key: string): Promise<Ticket | Refused> {
  try {
    return (await source.read(key)) ?? { status: 404, error: `the tracker has no ticket ${key}: nothing was moved` };
  } catch (error) {
    return { status: 503, error: `could not read ${key} from the tracker (${firstLine(error)}): nothing was moved` };
  }
}

/**
 * Send the ticket to the owning board, and write what it answered.
 *
 * @param asked the move under way
 * @param copy what is sent, and where
 */
async function sendCopy(asked: Asked, copy: Copy): Promise<Refiled | Refused> {
  const { deps, key, body } = asked;
  const { target, ticket, board } = copy, { repo, movedTo } = target;
  const filing = { title: ticket.title, priority: priorityOf(ticket.priority), who: await nameOf(deps.source, whoOf(body).who),
    description: `Moved from this board's ${key} (${ticket.url}): ${whyMoved(target, board)}.\n\n${ticket.description}` };
  const answer = await fileNoted(deps, key, { movedTo, filing });
  if ("refused" in answer) return { status: 502, error: `${answer.refused}; nothing was changed on ${key}` };
  if ("covered" in answer) return { status: 502, error: `${answer.covered.board} answered that ${answer.covered.key} already covers it, so nothing was filed; nothing was changed on ${key}` };
  const refiled: Refiled = { ...answer.filed, repo, movedTo, ...(body.who === BOARD && { byBoard: true as const }) };
  keepRecord(deps, key, refiled);
  return refiled;
}

/**
 * File on the owning board, with the send recorded until it answers, so one that got no answer, or a server error, is never repeated by the board (HEY-392).
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 * @param send the repository the owner is found by, and what is filed
 */
async function fileNoted(dependencies: MoveRouteDependencies, key: string, send: OwnerSend): Promise<OwnerAnswer> {
  noteUnconfirmed(dependencies.stateDir, key);
  const answer = await fileOnOwningBoard(dependencies.owning, send.movedTo, send.filing);
  if (!hasMaybeFiled(answer)) dropUnconfirmed(dependencies.stateDir, [key]);
  return answer;
}

/**
 * The priority's name for a ticket's number: 1 is the most urgent, 0 none. PURE.
 *
 * @param priority the ticket's number
 */
const priorityOf = (priority: number): Priority => PRIORITIES[priority - 1] ?? "none";
