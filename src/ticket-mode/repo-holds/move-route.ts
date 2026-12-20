// @ts-check
/**
 * `POST /api/tracker/<KEY>/move` with `{ state?, who?, confirm }` (HEY-138): a queued run of a moved repository is moved to the board that owns it, in one call.
 *
 * THE ROUTE `move_ticket` (`mcp/move-tool.ts`) POSTS. A person did this by hand for each ticket: filed it again on the other board, cancelled it here and removed it. It runs those steps in that order, and FILES BEFORE IT ACTS HERE: acting
 * here first could leave a cancelled ticket with no new one. What the owning board answered is written on the run at once (`Entry.refiled`), so a step that fails after it is finished by the same call again, which files nothing.
 *
 * NO STEP DONE HERE IS DONE AGAIN. Each is written on the run as it is done (`progress`), and the next call starts at the first that was not: a second comment or Decisions entry would be a second record of one move. A state
 * already set stands, whatever a later call names.
 *
 * A RUN THAT STARTED WHILE ITS TICKET WAS BEING FILED IS LEFT ALONE, since cancelling would close the ticket under its worker. The answer says to finish by hand (`byHand`): a stopped run is not a queued one, which this route moves.
 *
 * ONLY A RUN WITH NOTHING TO LOSE IS MOVED. A queued run can be a later round of work: with an open pull request or merged plan steps (`startedWorkOf`), cancelling its ticket would drop what answers them, as `remove` refuses to. A ticket
 * already closed is not filed again, and a tracker that cannot close it here is refused before anything is filed.
 *
 * IT LIVES UNDER `/api/tracker/`, WHICH THE TICKET HOOK REFUSES TO EVERY RUN (`BOARD_ROUTE_REFUSAL`): no run moves a ticket.
 */
import { withoutKeys } from "../../lib/without-keys.ts";
import { firstLine, recordDecision } from "../decision-route.ts";
import { nameOf } from "../pool-answer.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { PRIORITIES, type Priority, type Ticket, type TicketSource } from "../source.ts";
import { type Answer, commonRefusal, TITLE_CHARS, whoOf } from "../tracker-write-route.ts";
import { fileOnOwningBoard, type MovedRepo, movedRunOf, ownerWanted, type OwningBoardDeps, owningConnection, startedWorkOf } from "./owning-board.ts";

/** What the route acts on: the queue, the tracker, the clock, the pool's Remove, the pool's wake, and the owning board. */
export type MoveRouteDeps = Readonly<{
  store: { get: () => Queue; set: (next: Queue) => void };
  source: TicketSource;
  now: () => number;
  remove: (key: string) => Promise<void>;
  wake: () => void;
  owning: OwningBoardDeps;
}>;

/** A request as the route is given it. */
export type MoveRequest = Readonly<{ method: string; path: string; body: Readonly<Record<string, unknown>> }>;

/** The state a moved ticket is left in unless the call names another: Linear's name for it. */
export const MOVED_STATE = "Canceled";

/** The state types of a ticket that is closed already, as the tracker names them. */
const CLOSED_TYPES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

const MOVE = /^\/api\/tracker\/([A-Za-z0-9_-]+)\/move$/;

/** The keys being moved now, for each board's queue: a second call beside a slow first one would file a second ticket. */
const moving = new WeakMap<MoveRouteDeps["store"], Set<string>>();

/** What the owning board filed for a run, as the run keeps it. */
type Refiled = NonNullable<Entry["refiled"]>;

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
 * @param deps what the route acts on
 * @param request the request's method, path and body
 */
export async function moveRoute(deps: MoveRouteDeps, request: MoveRequest): Promise<Answer | undefined> {
  const { method, path, body } = request;
  const key = MOVE.exec(path)?.[1];
  if (method !== "POST" || key === undefined) return undefined;
  const refusal = commonRefusal(body, `moving ${key} to another board`) ?? stateRefusal(body.state);
  return refusal === null ? oneAtATime(deps, key, () => move({ deps, key, body })) : [400, { error: refusal }];
}

/**
 * Why `state` is no state's name, or null when it is one or is not given. PURE.
 *
 * @param state the request's `state`
 */
const stateRefusal = (state: unknown): string | null =>
  state === undefined || isStateName(state) ? null : "state must be the name of a state of the ticket's team, on one line";

/**
 * Whether `state` is one line that can name a state. PURE.
 *
 * @param state the request's `state`
 */
const isStateName = (state: unknown): boolean => typeof state === "string" && state.trim() !== "" && state.length <= TITLE_CHARS && !/[\r\n]/.test(state);

/**
 * Run `act` for `key`, unless a move of it is running, which is a 409.
 *
 * @param deps what the route acts on
 * @param key the ticket's key
 * @param act the move
 */
async function oneAtATime(deps: MoveRouteDeps, key: string, act: () => Promise<Answer>): Promise<Answer> {
  const busy = moving.get(deps.store) ?? new Set<string>();
  moving.set(deps.store, busy);
  if (busy.has(key)) return [409, { error: `${key} is being moved: wait for that call to answer` }];
  busy.add(key);
  return act().finally(() => busy.delete(key));
}

/**
 * File the queued run's ticket on the owning board, unless an earlier call did, and then close it here.
 *
 * @param asked the move as it was asked for
 */
async function move(asked: Asked): Promise<Answer> {
  const { deps, key } = asked;
  const queue = deps.store.get();
  const entry = queue.entries.find((each) => each.ticket.key === key && each.phase === "queued");
  if (entry?.refiled !== undefined) return finish({ ...asked, filed: entry.refiled });
  const moved = entry === undefined ? undefined : movedRunOf(entry, queue);
  if (entry === undefined || moved === undefined) return [409, { error: `${key} is not a queued run of a moved repository: nothing was moved` }];
  const kept = keptHereRefusal(deps.source, entry);
  if (kept !== undefined) return [409, { error: `${kept}: nothing was moved` }];
  const filed = await fileCopy(asked, moved);
  return "error" in filed ? [filed.status, { error: filed.error }] : finish({ ...asked, filed });
}

/**
 * Why the run stays here, or undefined when it can be moved: work it has done that the move would lose, or a tracker that could not then close its ticket. PURE.
 *
 * @param source the tracker
 * @param entry the queued run
 */
function keptHereRefusal(source: TicketSource, entry: Entry): string | undefined {
  const work = startedWorkOf(entry);
  if (work !== undefined) return `${entry.ticket.key} has ${work}, and cancelling its ticket would drop the run that answers for that work`;
  const closes = source.comment !== undefined && source.setState !== undefined;
  return closes ? undefined : `this instance's tracker cannot comment on ${entry.ticket.key} and move its state`;
}

/**
 * File the ticket on the board that owns where its repository moved, once a connection names that board and the ticket is read. Nothing has changed here when it is refused.
 *
 * @param asked the move under way, with no ticket filed yet
 * @param moved the run's repository and where it went
 */
async function fileCopy(asked: Asked, moved: MovedRepo): Promise<Refiled | Refused> {
  const { repo, movedTo } = moved;
  const read = asked.deps.owning.read();
  if (owningConnection(movedTo, read) === undefined) return { status: 409, error: `${repo} moved to ${movedTo}: nothing was moved; ${ownerWanted(movedTo, read.refusal)}` };
  const ticket = await movableTicketOf(asked.deps.source, asked.key);
  return "error" in ticket ? ticket : sendCopy(asked, moved, ticket);
}

/**
 * The ticket `key` when it is read and still open, or why it cannot be moved. A closed one may have been moved by hand already, and would be filed twice.
 *
 * @param source the tracker
 * @param key the ticket's key
 */
async function movableTicketOf(source: TicketSource, key: string): Promise<Ticket | Refused> {
  const ticket = await ticketOf(source, key);
  if ("error" in ticket || !CLOSED_TYPES.has(ticket.statusType ?? "")) return ticket;
  return { status: 409, error: `${key} is closed already (${ticket.status}): nothing was moved; remove it from the queue` };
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

/**
 * Send the ticket to the owning board, and write what it answered on the run.
 *
 * @param asked the move under way
 * @param moved the run's repository and where it went
 * @param ticket the ticket as the tracker holds it
 */
async function sendCopy(asked: Asked, moved: MovedRepo, ticket: Ticket): Promise<Refiled | Refused> {
  const { deps, key, body } = asked;
  const { repo, movedTo } = moved;
  const answer = await fileOnOwningBoard(deps.owning, movedTo, { title: ticket.title, priority: priorityOf(ticket.priority), who: await nameOf(deps.source, whoOf(body).who),
    description: `Moved from this board's ${key} (${ticket.url}): ${repo} moved to ${movedTo}.\n\n${ticket.description}` });
  if ("refused" in answer) return { status: 502, error: `${answer.refused}; nothing was changed on ${key}` };
  if ("covered" in answer) return { status: 502, error: `${answer.covered.board} answered that ${answer.covered.key} already covers it, so nothing was filed; nothing was changed on ${key}` };
  const refiled: Refiled = { ...answer.filed, repo, movedTo };
  const queue = deps.store.get();
  deps.store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, refiled } : entry)) });
  return refiled;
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
  deps.wake();
  return [200, { key, filed: newTicket, state, done }];
}

/**
 * Whether the run of `key` is on the queue and no longer queued, as its hold's release can make it while its ticket is being filed elsewhere. PURE.
 *
 * @param queue the queue as it is now
 * @param key the ticket's key
 */
const hasStarted = (queue: Queue, key: string): boolean => queue.entries.some((entry) => entry.ticket.key === key && entry.phase !== "queued");

/**
 * The steps that close the ticket here, in order: comment on it, record the move in its Decisions, move it to `state`, and take the run off the queue.
 *
 * @param move the move under way
 * @param state the state the ticket is left in
 */
function stepsOf(move: Move, state: string): readonly Step[] {
  return [
    { name: "comment", run: () => commentMoved(move) },
    { name: "decision", run: () => recordMoved(move) },
    { name: "state", run: () => leaveIn(move, state), state },
    { name: "remove", run: () => move.deps.remove(move.key) },
  ];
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
  const [status, written] = await recordDecision(deps, key, { text: `Moved to ${filed.key} on ${filed.board}: ${filed.repo} moved to ${filed.movedTo}`, ...whoOf(body) });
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
 * Run one step and write on the run that it is done: undefined when it was, else its name and why not.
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
 * Add `step` to the progress of the run being moved. A run already off the queue has nothing to write it on.
 *
 * @param move the move under way
 * @param step the step that was done
 */
function noteDone(move: Move, step: Step): void {
  const { deps: { store }, key } = move;
  const queue = store.get();
  store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key && entry.refiled !== undefined ? { ...entry, refiled: withStep(entry.refiled, step) } : entry)) });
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
  } catch (err) {
    return `${step.name}: ${firstLine(err)}`;
  }
}
