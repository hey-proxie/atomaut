// @ts-check
/**
 * `POST /api/tracker/<KEY>/move` with `{ repo?, state?, who?, confirm }` (HEY-138, HEY-318): a ticket of another board's repository is moved to that board, in one call.
 *
 * THE ROUTE `move_ticket` (`mcp/move-tool.ts`) POSTS. A person did this by hand for each ticket: filed it again on the other board, cancelled it here and removed it. It runs those steps in that order, and FILES BEFORE IT ACTS HERE: acting
 * here first could leave a cancelled ticket with no new one. What the owning board answered is written at once, in `moved-tickets.json` (`move-record.ts`) and on a queued run (`Entry.refiled`), so a step that fails after it is
 * finished by the same call again, which files nothing.
 *
 * NO STEP DONE HERE IS DONE AGAIN. Each is written as it is done (`progress`), and the next call starts at the first that was not: a second comment or Decisions entry would be a second record of one move. A state
 * already set stands, whatever a later call names.
 *
 * A LIVE RUN IS LEFT ALONE, since cancelling would close the ticket under its worker: it is stopped first. One that started while its ticket was being filed is answered with `byHand`.
 *
 * ONLY A TICKET WITH NOTHING TO LOSE IS MOVED. A queued or finished run can have an open pull request or merged plan steps (`startedWorkOf`): cancelling its ticket would drop what answers them, as `remove` refuses to. A ticket
 * already closed is not filed again, and a tracker that cannot close it here is refused before anything is filed.
 *
 * IT LIVES UNDER `/api/tracker/`, WHICH THE TICKET HOOK REFUSES TO EVERY RUN (`BOARD_ROUTE_REFUSAL`): no run moves a ticket.
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import { isBeingPublished } from "../board-view/pull-status-and-notes.ts";
import type { ConnectionsRead } from "../remote-access/connections.ts";
import { firstLine, recordDecision } from "../decisions/decision-route.ts";
import { nameOf } from "../pool/pool-answer.ts";
import { clearMove, type Entry, find, isLive, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { PRIORITIES, type Priority, type Ticket, type TicketSource } from "../ticket-source/source.ts";
import { type Answer, commonRefusal, TITLE_CHARS, whoOf } from "../board-routes/tracker-write-route.ts";
import { dropMoveRecord, moveRecordOf, saveMoveRecord } from "./move-record.ts";
import type { Refiled } from "./move-record.types.ts";
import { dropUnconfirmed, noteUnconfirmed } from "./unconfirmed-moves.ts";
import { type ElsewhereFiling, fileOnOwningBoard, mayHaveFiled, movedRepoOf as movedRepositoryOf, type OwnerAnswer, ownerWanted, type OwningBoardDeps as OwningBoardDependencies, owningConnection, startedWorkOf } from "./owning-board.ts";
import { type Elsewhere, hasMoved, namedRepositories, repositoryOwner } from "./repository-owner.ts";

/** What the route acts on: the queue, the tracker, the clock, the pool's Remove, Dismiss and hold on starts, the pool's wake, the owning board, and the state directory. */
export type MoveRouteDeps = Readonly<{
  store: { get: () => Queue; set: (next: Queue) => void };
  source: TicketSource;
  now: () => number;
  remove: (key: string) => Promise<void>;
  dismiss: (key: string) => Promise<void>;
  wake: () => void;
  /** Keeps the pool from starting a run of `key` until the answer is called. */
  holdStart: (key: string) => () => void;
  stateDir: string;
  owning: OwningBoardDependencies;
}>;

/** A request as the route is given it. */
export type MoveRequest = Readonly<{ method: string; path: string; body: Readonly<Record<string, unknown>> }>;

/** Who the board signs its own move as. */
const BOARD = "the board";

/** The state a moved ticket is left in unless the call names another: Linear's name for it. */
export const MOVED_STATE = "Canceled";

/** The state types of a ticket that is closed already, as the tracker names them. */
const CLOSED_TYPES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

const MOVE = /^\/api\/tracker\/([A-Za-z0-9_-]+)\/move$/;

/** An `owner/name`. */
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

/** The keys being moved now, for each board's queue: a second call beside a slow first one would file a second ticket. */
const moving = new WeakMap<MoveRouteDeps["store"], Set<string>>();

/** A move under way: what it acts on, the key, the request's body and the ticket already filed elsewhere. */
type Move = Readonly<{ deps: MoveRouteDeps; key: string; body: MoveRequest["body"]; filed: Refiled }>;

/** A move before its ticket is filed elsewhere. */
type Asked = Omit<Move, "filed">;

/** Why nothing was filed, and the status it is answered with. */
type Refused = Readonly<{ status: number; error: string }>;

/** One step that closes the ticket here: its name in the answer, what it does, and for the state step the state it leaves the ticket in. */
type Step = Readonly<{ name: string; run: () => Promise<unknown>; state?: string }>;

/** The steps that were done, and why the first that failed did. */
type Ran = Readonly<{ done: readonly string[]; failed?: string }>;

/**
 * The route's answer, or undefined when the request is not this route's. A move answers `[200, { key, filed, state, done }]`, and once the ticket is filed elsewhere it answers 200 whatever fails after: `{ key, filed, done, failed }`.
 *
 * @param dependencies what the route acts on
 * @param request the request's method, path and body
 */
export async function moveRoute(dependencies: MoveRouteDeps, request: MoveRequest): Promise<Answer | undefined> {
  const { method, path, body } = request;
  const key = MOVE.exec(path)?.[1];
  if (method !== "POST" || key === undefined) return undefined;
  const refusal = commonRefusal(body, `moving ${key} to another board`) ?? stateRefusal(body.state) ?? repositoryRefusal(body.repo);
  return refusal === null ? oneAtATime(dependencies, key, () => move({ deps: dependencies, key, body })) : [400, { error: refusal }];
}

/**
 * The same move, made by the board itself for a queued ticket whose repository `repo` it cannot push to (HEY-392, `away-moves.ts`).
 *
 * @param dependencies what the move acts on
 * @param key the ticket's key
 * @param repository the repository it is moved for, as owner/name
 */
export const moveByBoard = (dependencies: MoveRouteDeps, key: string, repository: string): Promise<Answer> =>
  oneAtATime(dependencies, key, () => move({ deps: dependencies, key, body: { repo: repository, who: BOARD, confirm: true } }));

/**
 * Why `state` is no state's name, or null when it is one or is not given. PURE.
 *
 * @param state the request's `state`
 */
const stateRefusal = (state: unknown): string | null =>
  state === undefined || isStateName(state) ? null : "state must be the name of a state of the ticket's team, on one line";

/**
 * Why `repo` is no repository's name, or null when it is one or is not given. PURE.
 *
 * @param repository the request's `repo`
 */
const repositoryRefusal = (repository: unknown): string | null => (repository === undefined || isRepository(repository) ? null : "repo must be a repository as owner/name");

/**
 * Whether `repo` is an `owner/name`. PURE.
 *
 * @param repository the request's `repo`
 */
const isRepository = (repository: unknown): boolean => typeof repository === "string" && REPOSITORY.test(repository);

/**
 * Whether `state` is one line that can name a state. PURE.
 *
 * @param state the request's `state`
 */
const isStateName = (state: unknown): boolean => typeof state === "string" && state.trim() !== "" && state.length <= TITLE_CHARS && !/[\r\n]/.test(state);

/**
 * Run `act` for `key`, unless a move of it is running, which is a 409. No run of it starts meanwhile: one could be cancelled under its worker.
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 * @param act the move
 */
async function oneAtATime(dependencies: MoveRouteDeps, key: string, act: () => Promise<Answer>): Promise<Answer> {
  const busy = moving.get(dependencies.store) ?? new Set<string>();
  moving.set(dependencies.store, busy);
  if (busy.has(key)) return [409, { error: `${key} is being moved: wait for that call to answer` }];
  busy.add(key);
  const release = dependencies.holdStart(key);
  return act().finally(() => {
    busy.delete(key);
    release();
  });
}

/**
 * File the ticket on the owning board, unless an earlier call did, and then close it here.
 *
 * @param asked the move as it was asked for
 */
async function move(asked: Asked): Promise<Answer> {
  const { deps, key } = asked;
  const entry = find(deps.store.get(), key);
  const earlier = earlierMove(deps, key);
  const kept = keptHereRefusal(deps, key, entry);
  if (kept !== undefined) return [409, { error: `${kept}: ${earlier === undefined ? "nothing was moved" : `nothing more was done; it is already filed as ${earlier.key} on ${earlier.board}`}` }];
  if (earlier !== undefined) return finish({ ...asked, filed: earlier });
  const filed = await fileCopy(asked, entry);
  return "error" in filed ? [filed.status, { error: filed.error }] : finish({ ...asked, filed });
}

/**
 * What the owning board filed for `key` in an earlier call, or undefined when none did.
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 */
const earlierMove = (dependencies: MoveRouteDeps, key: string): Refiled | undefined => find(dependencies.store.get(), key)?.refiled ?? moveRecordOf(dependencies.stateDir, key);

/**
 * Why the ticket stays here, or undefined when it can be moved: a run that is live, a talk session or being published, work its run has done that the move would lose, or a tracker that could not then close it.
 *
 * @param dependencies the tracker and the queue
 * @param key the ticket's key
 * @param entry its run, when it has one
 */
function keptHereRefusal(dependencies: MoveRouteDeps, key: string, entry: Entry | undefined): string | undefined {
  const { source, store } = dependencies;
  if (entry !== undefined && isLive(entry)) return `${key} is ${entry.phase}: stop its run first`;
  if (entry?.talk === true) return `${key} has a talk session queued: remove it first`;
  if (entry !== undefined && isBeingPublished(entry, store.get().publish)) return `${key}'s pull requests are being published: move it once the publish run has ended`;
  const work = entry === undefined ? undefined : startedWorkOf(entry);
  if (work !== undefined) return `${key} has ${work}, and cancelling its ticket would drop the run that answers for that work`;
  const closes = source.comment !== undefined && source.setState !== undefined;
  return closes ? undefined : `this instance's tracker cannot comment on ${key} and move its state`;
}

/**
 * File the ticket on the board that owns its repository, once the ticket is read, the repository is settled and a connection names that board. Nothing has changed here when it is refused.
 *
 * @param asked the move under way, with no ticket filed yet
 * @param entry the ticket's run, when it has one
 */
async function fileCopy(asked: Asked, entry: Entry | undefined): Promise<Refiled | Refused> {
  const ticket = await movableTicketOf(asked.deps.source, asked.key, entry);
  if ("error" in ticket) return ticket;
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- why the key must match
  // The queue's runs are found by the exact key, so another spelling of it would pass every check on the run.
  if (ticket.key !== asked.key) return { status: 409, error: `the tracker calls ${asked.key} ${ticket.key}: nothing was moved; call again with ${ticket.key}` };
  const read = asked.deps.owning.read();
  const target = targetOf(asked, { entry, ticket, read });
  if ("error" in target) return target;
  const owner = owningConnection(target.movedTo, read);
  if (owner === undefined) return { status: 409, error: `${target.repo} moved to ${target.movedTo}: nothing was moved; ${ownerWanted(target.movedTo, read.refusal)}` };
  return sendCopy(asked, { target, ticket, board: owner.name });
}

/** What says which repository a ticket is of: its run, its text and the connections. */
type Told = Readonly<{ entry: Entry | undefined; ticket: Ticket; read: ConnectionsRead }>;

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
 * The repository `slug` as another board's, or why it is not one.
 *
 * @param slug the `owner/name`
 * @param queue the queue holding the repositories and the record of moves
 * @param read the connections file as read
 */
function otherBoardsOf(slug: string, queue: Queue, read: ConnectionsRead): Elsewhere | Refused {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- why no clone is passed
  // No clone is asked: an unlisted repository is this board's or nobody's, and either way there is no board to move to.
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
  } catch (err) {
    return { status: 503, error: `could not read ${key} from the tracker (${firstLine(err)}): nothing was moved` };
  }
}

/** What is sent to the owning board: the repository, the ticket as the tracker holds it, and the connection that names that board. */
type Copy = Readonly<{ target: Elsewhere; ticket: Ticket; board: string }>;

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
  const refiled: Refiled = { ...answer.filed, repo, movedTo, ...(body.who === BOARD ? { byBoard: true as const } : {}) };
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
async function fileNoted(dependencies: MoveRouteDeps, key: string, send: Readonly<{ movedTo: string; filing: ElsewhereFiling }>): Promise<OwnerAnswer> {
  noteUnconfirmed(dependencies.stateDir, key);
  const answer = await fileOnOwningBoard(dependencies.owning, send.movedTo, send.filing);
  if (!mayHaveFiled(answer)) dropUnconfirmed(dependencies.stateDir, [key]);
  return answer;
}

/**
 * Why a ticket of the repository goes to `board`. PURE.
 *
 * @param target the repository
 * @param board the connection that names the board
 */
const whyMoved = (target: Elsewhere, board: string): string => (hasMoved(target) ? `${target.repo} moved to ${target.movedTo}` : `${target.repo} belongs to ${board}`);

/**
 * Whether the run has ended and never carried the move: only the record of moves keeps it then. PURE.
 *
 * @param entry the run
 */
const isFinishedWithoutRecord = (entry: Entry): boolean => entry.phase === "finished" && entry.refiled === undefined;

/**
 * Write what the owning board filed: in the record of moves, which outlasts the run, and on the run when it has one that is queued or live, or already carries it.
 *
 * @param dependencies what the route acts on
 * @param key the ticket's key
 * @param refiled what was filed, and the steps done
 */
function keepRecord(dependencies: MoveRouteDeps, key: string, refiled: Refiled): void {
  saveMoveRecord(dependencies.stateDir, key, refiled);
  const queue = dependencies.store.get();
  const entry = find(queue, key);
  if (entry === undefined || isFinishedWithoutRecord(entry)) return;
  dependencies.store.set({ ...queue, entries: queue.entries.map((each) => (each.ticket.key === key ? { ...each, refiled } : each)) });
}

/**
 * The priority's name for a ticket's number: 1 is the most urgent, 0 none. PURE.
 *
 * @param priority the ticket's number
 */
const priorityOf = (priority: number): Priority => PRIORITIES[priority - 1] ?? "none";

/**
 * Close the ticket here now its copy is filed. The answer names the new ticket whether or not every step was done.
 *
 * @param move the move under way
 */
async function finish(move: Move): Promise<Answer> {
  const { deps, key, body, filed } = move;
  const newTicket = withoutKeys(filed, "progress");
  if (hasStarted(deps.store.get(), key)) return [200, { key, filed: newTicket, done: [], byHand: true, failed: `${key} started while it was being filed: stop its run, cancel ${key} and remove it by hand` }];
  const asked = typeof body.state === "string" ? body.state.trim() : MOVED_STATE;
  const state = filed.progress?.state ?? asked;
  const { done, failed } = await runSteps(move, stepsOf(move, state));
  if (failed !== undefined) return [200, { key, filed: newTicket, done, failed }];
  dropMoveRecord(deps.stateDir, key);
  deps.wake();
  return [200, { key, filed: newTicket, state, done }];
}

/**
 * Whether the run of `key` is live, as its hold's release can make it while its ticket is being filed elsewhere. PURE.
 *
 * @param queue the queue as it is now
 * @param key the ticket's key
 */
const hasStarted = (queue: Queue, key: string): boolean => queue.entries.some((entry) => entry.ticket.key === key && isLive(entry));

/**
 * The steps that close the ticket here, in order: comment on it, record the move in its Decisions, move it to `state`, and take its run, when it has one, off the board.
 *
 * @param move the move under way
 * @param state the state the ticket is left in
 */
function stepsOf(move: Move, state: string): readonly Step[] {
  return [
    { name: "comment", run: () => commentMoved(move) },
    { name: "decision", run: () => recordMoved(move) },
    { name: "state", run: () => leaveIn(move, state), state },
    ...(find(move.deps.store.get(), move.key) === undefined ? [] : [{ name: "remove", run: () => takeOff(move) }]),
  ];
}

/**
 * Take the run off the board: Remove for a queued one, Dismiss for a finished one. The record of the run's state move is dropped first, so neither puts the ticket back over the state this move left it in.
 * THROWS when the pool cannot.
 *
 * @param move the move under way
 */
async function takeOff(move: Move): Promise<void> {
  const { deps: { store, remove, dismiss }, key } = move;
  store.set(clearMove(store.get(), key));
  await (find(store.get(), key)?.phase === "finished" ? dismiss(key) : remove(key));
}

/**
 * Comment on the ticket with where it went. THROWS when the tracker cannot post or refuses.
 *
 * @param move the move under way
 */
async function commentMoved(move: Move): Promise<void> {
  const { deps: { source }, key, filed } = move;
  if (source.comment === undefined) throw new Error("this tracker cannot post comments");
  await source.comment(key, `Moved to ${filed.key} on ${filed.board}: ${filed.url}`);
}

/**
 * Record the move in the ticket's Decisions. THROWS the route's sentence when it cannot be written.
 *
 * @param move the move under way
 */
async function recordMoved(move: Move): Promise<void> {
  const { deps, key, body, filed } = move;
  const [status, written] = await recordDecision(deps, key, { text: `Moved to ${filed.key} on ${filed.board}: ${whyMoved(filed, filed.board)}`, ...whoOf(body) });
  if (status !== 200) throw new Error((written as { error: string }).error);
}

/**
 * Move the ticket to `state`. THROWS when the tracker cannot or refuses.
 *
 * @param move the move under way
 * @param state the state's name
 */
async function leaveIn(move: Move, state: string): Promise<void> {
  const { deps: { source }, key } = move;
  if (source.setState === undefined) throw new Error("this tracker cannot move a ticket to a named state");
  await source.setState(key, state);
}

/**
 * Run the steps in order until one fails, passing over those an earlier call did.
 *
 * @param move the move under way
 * @param steps the steps from here on
 * @param done the names of those done
 */
async function runSteps(move: Move, steps: readonly Step[], done: readonly string[] = []): Promise<Ran> {
  const [step, ...rest] = steps;
  if (step === undefined) return { done };
  const failed = move.filed.progress?.done.includes(step.name) === true ? undefined : await runAndNote(move, step);
  return failed === undefined ? runSteps(move, rest, [...done, step.name]) : { done, failed };
}

/**
 * Run one step and write that it is done: undefined when it was, else its name and why not.
 *
 * @param move the move under way
 * @param step what to run
 */
async function runAndNote(move: Move, step: Step): Promise<string | undefined> {
  const failed = await failureOf(step);
  if (failed === undefined) noteDone(move, step);
  return failed;
}

/**
 * Add `step` to the progress of the move.
 *
 * @param move the move under way
 * @param step the step that was done
 */
function noteDone(move: Move, step: Step): void {
  const { deps, key } = move;
  const kept = earlierMove(deps, key);
  if (kept !== undefined) keepRecord(deps, key, withStep(kept, step));
}

/**
 * `refiled` with `step` among those done. PURE.
 *
 * @param refiled what the run keeps of its move
 * @param step the step that was done
 */
function withStep(refiled: Refiled, step: Step): Refiled {
  const done = [...(refiled.progress?.done ?? []), step.name];
  return { ...refiled, progress: { ...refiled.progress, done, ...(step.state === undefined ? {} : { state: step.state }) } };
}

/**
 * Run one step: undefined when it was done, else its name and why not.
 *
 * @param step what to run, with the name it is reported under
 */
async function failureOf(step: Step): Promise<string | undefined> {
  try {
    await step.run();
    return undefined;
  } catch (error) {
    return `${step.name}: ${firstLine(error)}`;
  }
}
