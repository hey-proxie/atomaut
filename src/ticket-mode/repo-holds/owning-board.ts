// @ts-check
/**
 * HEY-138: the board that owns a repository that moved, and filing a ticket there.
 *
 * A HOLD ALONE ONLY STOPS STARTS. After a11ign/agent-org moved to hey-proxie/atomaut the a11ign board held its clone (`holds.ts`) and still filed its workers' findings for it, so a person moved them by hand. What a board would
 * file for a moved repository goes to the board that owns it, or is not filed at all.
 *
 * THE OWNER IS DECLARED, NEVER GUESSED: the connection in `connections.json` (`../remote-access/connections.ts`) whose `repos` lists where the repository went. That file already holds how to reach each other instance and its key, so this
 * board holds no second tracker key and never writes another workspace's tracker: it posts the other board's own `POST /api/tracker/tickets`, the write its `file_ticket` makes, with its own label and Decisions entry.
 * `remote-proxy.ts`'s list of what a browser may have passed on stays closed to `/api/tracker/`: this sends with its `httpForward` alone.
 */
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { type Connection, type Connections, type ConnectionsRead, createConnections, readConnections, type Target, via } from "../remote-access/connections.ts";
import type { Entry, Queue, RepoHold as RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import { redact } from "../remote-access/remote.ts";
import { httpForward } from "../remote-access/remote-proxy.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";
import { currentSlug } from "../repo-moves/moves.ts";
import type { Priority } from "../ticket-source/source.ts";
import { heldRepositoryOf, reposOfEntry } from "./holds.ts";

/** A clone whose repository moved: its key, the hold that says so, and where it went. */
export type MovedRepo = Readonly<{ repo: string; hold: RepositoryHold; movedTo: string }>;

/** What another board is asked to file. */
export type ElsewhereFiling = Readonly<{ title: string; description: string; priority: Priority; who: string; unlessCovered?: true }>;

/** A ticket filed on another board: its key and address there, and the connection that names that board. */
export type FiledElsewhere = Readonly<{ key: string; url: string; board: string }>;

/** A ticket of the owning board that already names the filing's title, so nothing was filed (HEY-218): its key and the connection that names that board. */
export type CoveredElsewhere = Readonly<{ key: string; board: string }>;

/** What a filing on the owning board came to: the ticket, the ticket that covers it, or why there is none. `unowned` says no connection names the repository, so nothing was sent; `unanswered` that it was sent and no answer came, so it may have been filed; `failed` that the board answered with a server error, which its own tracker's lost response also gives. */
export type OwnerAnswer = Readonly<{ filed: FiledElsewhere }> | Readonly<{ covered: CoveredElsewhere }> | Readonly<{ refused: string; unowned: boolean; unanswered?: true; failed?: true }>;

/**
 * Whether the owning board may hold the ticket although it answered with none. PURE.
 *
 * @param answer what the send came to
 */
export const mayHaveFiled = (answer: OwnerAnswer): boolean => "refused" in answer && (answer.unanswered === true || answer.failed === true);

/** A filing that came to no ticket. */
type NotFiled = Extract<OwnerAnswer, { refused: string }>;

/** The first status that says the answering board failed, not that it refused. */
const SERVER_ERROR = 500;

/** How the owning board is found and reached: the connections file as read, what reaches each connection, and how a request is sent to it. */
export type OwningBoardDeps = Readonly<{
  read: () => ConnectionsRead;
  connect: (connections: readonly Connection[]) => Pick<Connections, "reach" | "close">;
  forward: Forward;
}>;

/**
 * The real {@link OwningBoardDeps} of the board whose port and key file are `local`.
 *
 * @param local this machine's instance, which `createConnections` is given as the page's service gives it
 */
export const owningBoardDeps = (local: Readonly<{ port: number; keyPath: string }>): OwningBoardDeps =>
  ({ read: () => readConnections(), connect: (connections) => createConnections(connections, { local }), forward: httpForward });

/**
 * The moved repository a queued run is held for, or undefined for a run that is not queued, that no hold stops (a talk session), or whose repository has not moved. PURE.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
export const movedRunOf = (entry: Entry, queue: Pick<Queue, "repoHolds">): MovedRepo | undefined =>
  entry.phase === "queued" && heldRepositoryOf(entry, queue) !== undefined ? movedRepoOf(entry, queue) : undefined;

/**
 * The first repository `entry` works in that moved, whatever else holds the run and whatever its phase: a finding of a running worker counts too. PURE.
 *
 * @param entry the run
 * @param queue the queue holding the repositories
 */
export const movedRepoOf = (entry: Entry, queue: Pick<Queue, "repoHolds">): MovedRepo | undefined =>
  queue.repoHolds === undefined ? undefined : reposOfEntry(entry).map((repository) => movedRepoNamed(queue, repository)).find((moved) => moved !== undefined);

/**
 * The moved repository the board holds for a transfer when `repository` (`owner/name`, in any case) is its configured name, the name it moved to, or a name the record of moves leads to it, else undefined. A detector reads the repository
 * as the code host lists it, which after a transfer is either name (HEY-217). Only a `transfer` or `access` hold with a `movedTo` counts. PURE.
 *
 * @param queue the queue holding the repositories and the record of moves
 * @param repository the repository an item is about, as `owner/name`
 */
export function movedRepoOfRepository(queue: Pick<Queue, "repoHolds" | "repoMoves">, repository: string): MovedRepo | undefined {
  const names = [repository.toLowerCase(), currentSlug(queue.repoMoves, repository).toLowerCase()];
  return Object.keys(queue.repoHolds ?? {}).map((repositoryKey) => movedRepoNamed(queue, repositoryKey)).find((moved) => moved !== undefined && names.some((name) => isNamedBy(moved, name)));
}

/**
 * Whether the lower-cased `name` is the moved repository's configured name or the name it moved to. PURE.
 *
 * @param moved the moved repository
 * @param name the lower-cased `owner/name`
 */
const isNamedBy = (moved: MovedRepo, name: string): boolean => [moved.hold.configured, moved.movedTo].some((each) => each?.toLowerCase() === name);

/**
 * What a run has already done that cancelling its ticket would lose, or undefined when it has done nothing: an open pull request the run is the board's way to answer, the one it is stacked on included, or plan steps that merged. PURE.
 *
 * @param entry the run
 */
export function startedWorkOf(entry: Entry): string | undefined {
  const base = entry.stepBase !== undefined && entry.stepBase.ended === undefined ? [entry.stepBase] : [];
  const open = [...openPulls(entry), ...base].map(({ url }) => url);
  if (open.length > 0) return `an open pull request (${open.join(", ")})`;
  if (entry.continues !== undefined) return "pull requests already merged";
  return (entry.steps?.length ?? 0) > 0 ? "plan steps already merged" : undefined;
}

/**
 * The hold's repository and target when the board holds `repo` because it moved, else undefined. PURE.
 *
 * @param queue the queue holding the repositories
 * @param repository the clone key
 */
export function movedRepoNamed(queue: Pick<Queue, "repoHolds">, repository: string): MovedRepo | undefined {
  const holds = queue.repoHolds ?? {};
  const hold = Object.hasOwn(holds, repository) ? holds[repository] : undefined;
  return hold !== undefined && saysWhere(hold) && hold.movedTo !== undefined ? { repo: repository, hold, movedTo: hold.movedTo } : undefined;
}

/** Whether a `hold` of this kind says where its repository went. PURE. */
const saysWhere = (hold: RepositoryHold): boolean => hold.kind === "transfer" || hold.kind === "access";

/**
 * File `filing` on the board that owns `movedTo`, and close what was opened to reach it.
 *
 * @param dependencies how that board is found and reached
 * @param movedTo the repository that moved, as `owner/name`
 * @param filing what to file
 */
export async function fileOnOwningBoard(dependencies: OwningBoardDeps, movedTo: string, filing: ElsewhereFiling): Promise<OwnerAnswer> {
  const read = dependencies.read();
  const owner = owningConnection(movedTo, read);
  if (owner === undefined) return { refused: `no connection owns ${movedTo}: ${ownerWanted(movedTo, read.refusal)}`, unowned: true };
  const connections = dependencies.connect(read.connections);
  return postFiling({ connections, forward: dependencies.forward, owner }, filing).finally(() => connections.close());
}

/**
 * The connection whose `repos` lists `movedTo`, ignoring case, or undefined. A connections file that was refused reads as this machine's instance alone, which owns none.
 *
 * @param movedTo the repository, as `owner/name`
 * @param read the connections file as read
 */
export function owningConnection(movedTo: string, read: ConnectionsRead): Connection | undefined {
  const wanted = movedTo.toLowerCase();
  return read.connections.find((connection) => connection.kind !== "local" && (connection.repos ?? []).some((repository) => repository.toLowerCase() === wanted));
}

/**
 * What a person does about a repository no connection owns, for the end of a refusal. A refused connections file is said too: it may be why. PURE.
 *
 * @param movedTo the repository, as `owner/name`
 * @param refusal why the connections file was refused, or null
 */
export const ownerWanted = (movedTo: string, refusal: string | null = null): string =>
  `file it on the board that owns ${movedTo}, or add "${movedTo}" to the repos of that board's connection in connections.json${refusal === null ? "" : ` (${refusal})`}`;

/** The connection that owns the repository, and how a request reaches it. */
type Owner = Readonly<{ connections: Pick<Connections, "reach">; forward: Forward; owner: Connection }>;

/**
 * Post `filing` to the owner's `POST /api/tracker/tickets`.
 *
 * @param to the owning connection and how it is reached
 * @param filing what to file
 */
async function postFiling(to: Owner, filing: ElsewhereFiling): Promise<OwnerAnswer> {
  const reached = await reachOwner(to);
  return "refused" in reached ? reached : sendFiling(to, reached, filing);
}

/**
 * How a request reaches the owning board now, or why it cannot be reached, in which case nothing was sent.
 *
 * @param to the owning connection and how it is reached
 */
async function reachOwner(to: Owner): Promise<Target | NotFiled> {
  const { connections, owner } = to;
  try {
    return await connections.reach(owner.name);
  } catch (error) {
    return notFiled(`cannot reach ${owner.name} ${via(owner)}: ${whyOf(error)}`);
  }
}

/**
 * Send `filing` to `target`. A request that got no answer may still have arrived, and the sentence says so.
 *
 * @param to the owning connection and how it is reached
 * @param target where the request goes
 * @param filing what to file
 */
async function sendFiling(to: Owner, target: Target, filing: ElsewhereFiling): Promise<OwnerAnswer> {
  const { forward, owner } = to;
  try {
    const answer = await forward(target, { method: "POST", path: "/api/tracker/tickets", body: JSON.stringify({ ...filing, confirm: true }) });
    return answerOf(owner.name, answer.status, answer.body);
  } catch (error) {
    return { ...notFiled(`no answer from ${owner.name} ${via(owner)} (${whyOf(error)}): check that board before filing it again`), unanswered: true };
  }
}

/**
 * A filing that did not come back as a ticket, though a connection owns the repository. PURE.
 *
 * @param words why
 */
const notFiled = (words: string): NotFiled => ({ refused: words, unowned: false });

/**
 * What an error says, with any key in it masked. PURE.
 *
 * @param error what was thrown
 */
const whyOf = (error: unknown): string => redact(String((error as Error)?.message ?? error));

/**
 * The owning board's answer as this one reads it: the ticket it filed, or its own sentence.
 *
 * @param board the connection's name
 * @param status the status it answered with
 * @param body the body it answered with
 */
function answerOf(board: string, status: number, body: string): OwnerAnswer {
  const { key, url, error, covered } = parsedObject(body);
  if (status === 200 && typeof key === "string" && covered === true) return { covered: { key, board } };
  if (status === 200 && typeof key === "string" && typeof url === "string") return { filed: { key, url, board } };
  const refusal = notFiled(`${board} did not file it: ${typeof error === "string" ? error : `it answered ${status} with no ticket`}`);
  return status >= SERVER_ERROR ? { ...refusal, failed: true } : refusal;
}

/**
 * The object `body` is as JSON, or an empty one. PURE.
 *
 * @param body the answer's text
 */
function parsedObject(body: string): Readonly<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

