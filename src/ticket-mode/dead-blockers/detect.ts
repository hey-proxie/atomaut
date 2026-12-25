// @ts-check
/**
 * Which blockers of queued tickets nobody is working on (HEY-263). PURE.
 *
 * The walk starts at every queued run and follows each ticket that `waitsOn` says still holds it, and on through what those wait on. A ticket is ALIVE when something will move it by itself, FOLLOWED when its own wait is what
 * matters, DEAD when nothing will, and UNKNOWN when the board cannot tell. A dead ticket is a root, and so is a loop of tickets that reach themselves. `sweep.ts` reads the tracker for the off-board tickets the walk reaches.
 */
import { crashedRunOf } from "../board-view/crashed-blockers.ts";
import { awaitsNextPass } from "../board-view/plan-steps.ts";
import { awaitsDeclaration } from "../board-view/declaration-wait.ts";
import { isParked, waitsOn } from "../board-view/pull-status-and-notes.ts";
import { CONCLUDED, openPulls, pullsOf, RESULT_KINDS } from "../board-view/view-types-and-filters.ts";
import { waitEndsIn } from "../board-view/waits-on.ts";
import { DO_NOT_QUEUE, isOpenBlocker } from "../idle-fill/detect.ts";
import { find, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { queueToContinue } from "../queue/queue-next-step.ts";
import { retryRefusal } from "../queue/queue-retry-refusal.ts";
import { leftToAPersonBy } from "../queue/run-log.ts";
import type { Blocker, PullState, Ticket } from "../ticket-source/source.ts";
import { isFollowed } from "../unblocked/detect.ts";

/** The target of every signal of a dead blocker starts with this: what tells its `long-wait` items from another source's. */
export const DEAD_BLOCKER_TARGET = "dead-blocker:";

/** The most of an outcome's reason a signal repeats. */
const REASON_LIMIT = 160;

/** What the tracker said of a ticket off the board: the ticket (null when it has none by that key), its blockers, the pull requests it links, and the other instance that holds it, or null. */
export type TicketFacts = Readonly<{ ticket: Ticket | null; blockers: readonly Blocker[]; pulls: Readonly<Record<string, PullState>>; heldBy: string | null }>;

/** What the walk reads: the queue, what the tracker said of tickets off the board, and the instance's ticket label (null when it names none). */
export type Board = Readonly<{ queue: Queue; facts: ReadonlyMap<string, TicketFacts>; label: string | null }>;

/** A wait of one ticket on another: `blocks` when the tracker holds it as "`key` blocks the waiter", with the blocker's state type and name as the waiter's list last read them. */
type Edge = Readonly<{ key: string; blocks: boolean; state?: string; status?: string }>;

/** Why nothing works on a ticket, and the call that starts it, or null when nothing can; `missing` when the tracker has no ticket by its key. */
type Death = Readonly<{ why: string; start: string | null; missing?: true }>;

type Verdict = Readonly<{ kind: "alive" | "unknown" } | { kind: "follow"; next: readonly Edge[] } | ({ kind: "dead" } & Death)>;

const ALIVE: Verdict = { kind: "alive" };
const UNKNOWN: Verdict = { kind: "unknown" };

/** A queued ticket a root holds, with the ticket it goes through to it, or null when it waits on it directly. */
export type Held = Readonly<{ key: string; through: string | null }>;

/** Something that holds queued tickets and that nobody is working on: the ticket's key (a loop's smallest), every queued ticket held, and why with the call that ends it. */
export type Root = Readonly<{ key: string; held: readonly Held[]; reason: string; act: string }>;

/** What a walk found: the roots, the tickets off the board it reached (whose facts it wants), and the tickets it could not judge. */
export type Walk = Readonly<{ roots: readonly Root[]; offBoard: ReadonlySet<string>; unknown: ReadonlySet<string> }>;

/** The tickets reached: each one's verdict, in the order they were reached. */
type Graph = Map<string, Verdict>;

const byKey = (a: string, b: string): number => a.localeCompare(b, "en", { numeric: true });

/**
 * The waits out of `verdict`'s ticket.
 * @param verdict where a ticket stands
 */
const nextOf = (verdict: Verdict | undefined): readonly Edge[] => (verdict?.kind === "follow" ? verdict.next : []);

/**
 * The walk of the waits of every queued run of `board`, with the roots that hold them. PURE.
 * @param board the queue, the facts of off-board tickets and the ticket label
 */
export function walkWaits(board: Board): Walk {
  const offBoard = new Set<string>();
  const queued = board.queue.entries.filter(({ phase }) => phase === "queued").map(({ ticket }) => ticket.key).sort(byKey);
  const graph = reach(board, queued, offBoard);
  const unknown = new Set([...graph].filter(([, verdict]) => verdict.kind === "unknown").map(([key]) => key));
  return { roots: rootsOf(graph, queued), offBoard, unknown };
}

/**
 * Every ticket the walk reaches from `queued`, each judged once, so a loop ends it. An off-board ticket reached is added to `offBoard`.
 * @param board what the walk reads
 * @param queued the queued tickets' keys
 * @param offBoard collects the off-board tickets reached
 */
function reach(board: Board, queued: readonly string[], offBoard: Set<string>): Graph {
  const graph: Graph = new Map();
  const toJudge: Edge[] = queued.map((key) => ({ key, blocks: false }));
  for (const edge of toJudge) toJudge.push(...judge(board, { graph, offBoard }, edge));
  return graph;
}

/**
 * Judge the ticket `edge` waits on, unless it was judged already (one that could not be is judged again by a later wait on it), and give the waits to follow from it.
 * @param board what the walk reads
 * @param walked the tickets reached so far, and those of them off the board
 * @param edge the wait that reached the ticket
 */
function judge(board: Board, walked: Readonly<{ graph: Graph; offBoard: Set<string> }>, edge: Edge): readonly Edge[] {
  if ((walked.graph.get(edge.key)?.kind ?? "unknown") !== "unknown") return [];
  const entry = find(board.queue, edge.key);
  if (entry === undefined && edge.state !== "unknown") walked.offBoard.add(edge.key);
  const verdict = entry === undefined ? offBoardVerdict(board, edge) : onBoardVerdict(board, entry, edge);
  walked.graph.set(edge.key, verdict);
  return nextOf(verdict);
}

/**
 * The waits of `entry`, as edges: each ticket `waitsOn` says still holds it.
 * @param entry a queued run
 * @param entries every run on the board
 */
const blockerEdges = (entry: Entry, entries: readonly Entry[]): Edge[] => waitsOn(entry, entries).map(({ key, state, status }) => ({ key, state, status, blocks: true }));

/**
 * Where the run `entry` leaves its ticket. A queued one waits on its blockers or is due to start, one starting or running is at work, and a finished one is judged by what it ended in.
 * @param board what the walk reads
 * @param entry the ticket's run
 * @param edge the wait that reached it
 */
function onBoardVerdict(board: Board, entry: Entry, edge: Edge): Verdict {
  if (entry.phase === "queued") {
    const next = blockerEdges(entry, board.queue.entries);
    return next.length === 0 ? ALIVE : { kind: "follow", next };
  }
  return entry.phase === "finished" ? finishedVerdict(board, entry, edge) : ALIVE;
}

/**
 * Where the finished run `entry` leaves its ticket: alive when the tracker has settled it, it is in review, the board is reading what its merged pull requests declared, or it starts its next pass itself; followed when it waits on a ticket; a crash is the `crashed` item's; else dead.
 * @param board what the walk reads
 * @param entry the finished run
 * @param edge the wait that reached it
 */
function finishedVerdict(board: Board, entry: Entry, edge: Edge): Verdict {
  const { key } = entry.ticket;
  if (waitEndsIn(entry.trackerState ?? "") || isStillUnderWay(entry)) return ALIVE;
  if (entry.waitingOnTicket !== undefined) return { kind: "follow", next: [{ key: entry.waitingOnTicket.key, blocks: false }] };
  if (crashedRunOf(key, board.queue.entries) !== null) return ALIVE;
  return { kind: "dead", why: `${endOf(entry)}, and the tracker says ${edge.status || entry.ticket.status}`, start: startOfFinished(entry) };
}

/** Whether the finished run `entry` is not over: a pull request is open, the board is reading what its merged ones declared, or its next pass is due. PURE. */
const isStillUnderWay = (entry: Entry): boolean => openPulls(entry).length > 0 || awaitsNextPass(entry) || awaitsDeclaration(entry);

/**
 * How the finished run `entry` ended, as a signal says it.
 * @param entry the finished run
 */
function endOf(entry: Entry): string {
  const { outcome } = entry;
  const merged = pullsOf(entry).some(({ url }) => entry.pullStates?.[url] === "merged");
  const reason = outcome !== undefined && "reason" in outcome ? outcome.reason.split("\n")[0].slice(0, REASON_LIMIT).trim() : "";
  const ended = outcome === undefined ? "its run finished with no outcome" : `its run finished as ${outcome.kind}`;
  return `${ended} ${merged ? "with only part of it merged" : "without a merge"}${reason === "" ? "" : ` (${reason})`}`;
}

/**
 * The call that starts the ticket of the finished run `entry` again, which depends on what the board would refuse.
 * @param entry the finished run
 */
function startOfFinished(entry: Entry): string {
  const { key } = entry.ticket;
  const kind = entry.outcome?.kind ?? "";
  if (queueToContinue(entry) !== null) return `queue(keys: ["${key}"]) starts what remains`;
  if (CONCLUDED.has(kind) || RESULT_KINDS.has(kind)) return `dismiss(key: "${key}", confirm: true) then queue(keys: ["${key}"]) starts it again`;
  if (isParked(entry)) return `answer its run (pane(key: "${key}") shows it), or close(key: "${key}", confirm: true) then retry(key: "${key}")`;
  return retryRefusal(entry) === null ? `retry(key: "${key}") starts it again` : `queue(keys: ["${key}"]) starts it`;
}

/**
 * Where a ticket off the board stands, from what the tracker said of it.
 * @param board what the walk reads
 * @param edge the wait that reached it
 */
function offBoardVerdict(board: Board, edge: Edge): Verdict {
  const facts = board.facts.get(edge.key);
  if (edge.state === "unknown" || facts === undefined) return UNKNOWN;
  const { ticket } = facts;
  if (ticket === null) return { kind: "dead", why: "the tracker has no ticket by that key", start: null, missing: true };
  if (waitEndsIn(ticket.statusType ?? "") || Object.values(facts.pulls).includes("open") || facts.heldBy !== null) return ALIVE;
  const next = waitsOfOffBoard(board, ticket, facts.blockers);
  if (next.length > 0) return { kind: "follow", next };
  const parked = isParkedByAPerson(board, ticket) ? "; a person parked it" : "";
  return { kind: "dead", why: `it is ${ticket.status} with no run on the board${parked}`, start: `queue(keys: ["${edge.key}"]) starts it` };
}

/**
 * What the off-board `ticket` waits on and starts after by itself: a parent's open sub-issues, or the open blockers of a ticket the `unblocked` pass will queue when they finish.
 * @param board what the walk reads
 * @param ticket as the tracker read it
 * @param blockers the tickets that block it
 */
function waitsOfOffBoard(board: Board, ticket: Ticket, blockers: readonly Blocker[]): Edge[] {
  const children = ticket.children ?? [];
  if (children.length > 0) return children.map((key) => ({ key, blocks: false }));
  if (!willBeQueued(board, ticket)) return [];
  return blockers.filter(isOpenBlocker).map(({ key, state, status }) => ({ key, state, status, blocks: true }));
}

/**
 * Whether the board queues `ticket` once its blockers are done: it follows it ({@link isFollowed}) and no person parked it.
 * @param board what the walk reads
 * @param ticket as the tracker read it
 */
function willBeQueued(board: Board, ticket: Ticket): boolean {
  return board.label !== null && isFollowed(ticket, board.label) && !isParkedByAPerson(board, ticket);
}

/**
 * Whether a person parked `ticket`: the label `do not queue`, or a last run left to a person.
 * @param board what the walk reads
 * @param ticket as the tracker read it
 */
function isParkedByAPerson(board: Board, ticket: Ticket): boolean {
  const labelled = (ticket.labels ?? []).some(({ name }) => name.trim().toLowerCase() === DO_NOT_QUEUE);
  return labelled || leftToAPersonBy(board.queue, ticket.key) !== null;
}

/** A set of tickets nobody moves: one dead ticket, or the members of a loop, the smallest key first. */
type Stuck = Readonly<{ members: readonly string[]; death?: Death }>;

/**
 * The roots of `graph` that hold at least one of the `queued` tickets, by key.
 * @param graph the tickets reached
 * @param queued the queued tickets' keys, in order
 */
function rootsOf(graph: Graph, queued: readonly string[]): Root[] {
  const reached = new Map(queued.map((key) => [key, reachedFrom(graph, key)]));
  const roots = stuckIn(graph).map((stuck) => {
    const held = queued.flatMap((key) => heldThrough(stuck, key, reached.get(key) ?? new Map()));
    return { ...rootOf(graph, stuck, held), held };
  });
  return roots.filter(({ held }) => held.length > 0).sort((a, b) => byKey(a.key, b.key));
}

/**
 * The tickets `from` reaches by one wait or more, each with the first ticket on a shortest way there.
 * @param graph the tickets reached
 * @param from the ticket the walk starts at
 */
function reachedFrom(graph: Graph, from: string): Map<string, string> {
  const first = new Map(nextOf(graph.get(from)).map(({ key }) => [key, key]));
  for (const [at, via] of first) for (const { key } of nextOf(graph.get(at))) addUnseen(first, key, via);
  return first;
}

/**
 * Put `value` under `key` unless the key has one: what a walk that visits each ticket once adds by.
 * @param visited what was reached, in the order it was
 * @param key the ticket
 * @param value how it was reached
 */
function addUnseen<T>(visited: Map<string, T>, key: string, value: T): void {
  if (!visited.has(key)) visited.set(key, value);
}

/**
 * The dead tickets and the loops of `graph`.
 * @param graph the tickets reached
 */
function stuckIn(graph: Graph): Stuck[] {
  const dead = [...graph].flatMap(([key, verdict]) => (verdict.kind === "dead" ? [{ members: [key], death: verdict }] : []));
  const reached = new Map([...graph.keys()].map((key) => [key, reachedFrom(graph, key)]));
  const looping = [...graph.keys()].filter((key) => reached.get(key)?.has(key)).sort(byKey);
  const loops: string[][] = [];
  for (const key of looping) {
    const loop = loops.find(([first]) => reached.get(first)?.has(key) && reached.get(key)?.has(first));
    if (loop === undefined) loops.push([key]);
    else loop.push(key);
  }
  return [...dead, ...loops.map((members) => ({ members }))];
}

/**
 * The queued ticket `key` as `stuck` holds it, or nothing when it does not.
 * @param stuck a dead ticket or a loop
 * @param key the queued ticket
 * @param first what it reaches, with the first ticket on the way
 */
function heldThrough(stuck: Stuck, key: string, first: ReadonlyMap<string, string>): Held[] {
  if (stuck.members.includes(key)) return [{ key, through: null }];
  const hit = [...first].find(([reached]) => stuck.members.includes(reached));
  if (hit === undefined) return [];
  const [reached, via] = hit;
  return [{ key, through: via === reached ? null : via }];
}

/**
 * The keys joined as a sentence: `A`, `A and B`, `A, B and C`.
 * @param names what to join
 */
const joined = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * The root of `stuck`, with why it holds `held` and the call that ends it.
 * @param graph the tickets reached
 * @param stuck a dead ticket or a loop
 * @param held the queued tickets it holds
 */
function rootOf(graph: Graph, stuck: Stuck, held: readonly Held[]): Omit<Root, "held"> {
  const [key] = stuck.members;
  const names = joined(held.map((each) => (each.through === null ? each.key : `${each.key} (through ${each.through})`)));
  const waits = held.length === 1 ? "waits" : "wait";
  if (stuck.death === undefined) return loopRoot(graph, key, `${names} ${waits} on a loop, which nothing ends`);
  return { key, reason: `${names} ${waits} on ${key}, which nobody is working on: ${stuck.death.why}`, act: deathAct(graph, key, stuck.death) };
}

/**
 * The calls that end the wait on the dead ticket `key`: start it, unlink it from the tickets it blocks directly, or close it.
 * @param graph the tickets reached
 * @param key the dead ticket
 * @param death why it is dead
 */
function deathAct(graph: Graph, key: string, death: Death): string {
  if (death.missing) return queueAgainAct(graph, key);
  const blocked = [...graph].filter(([, verdict]) => nextOf(verdict).some((edge) => edge.blocks && edge.key === key)).map(([waiter]) => waiter).sort(byKey);
  const unlinks = blocked.map((waiter) => unlinkCall(key, waiter)).join(" and ");
  const close = `set_state(key: "${key}", state: "<Done or Canceled>", reason: "<why>", confirm: true) closes it`;
  const calls = [death.start, unlinks === "" ? null : `${unlinks} removes the wait`, death.start === null ? null : close];
  return calls.filter((call) => call !== null).join("; or ");
}

/**
 * The calls that drop a wait on a ticket the tracker does not have: `unlink` is refused for it, so each run that waits on it is taken off the board and queued again.
 * @param graph the tickets reached
 * @param key the missing ticket
 */
function queueAgainAct(graph: Graph, key: string): string {
  const waiters = [...graph].filter(([, verdict]) => nextOf(verdict).some((edge) => edge.key === key)).map(([waiter]) => waiter).sort(byKey);
  return waiters.map((waiter) => `remove(key: "${waiter}", confirm: true) then queue(keys: ["${waiter}"])`).join(" and ") + " drops the wait";
}

/**
 * The `unlink` call that removes "`blocker` blocks `waiter`".
 * @param blocker the ticket that blocks
 * @param waiter the ticket it blocks
 */
const unlinkCall = (blocker: string, waiter: string): string => `unlink(key: "${blocker}", other: "${waiter}", kind: "blocks", reason: "<why>", confirm: true)`;

/**
 * A loop's root: the way round it from its smallest key, and the `unlink` of one relation of it.
 * @param graph the tickets reached
 * @param start the loop's smallest key
 * @param lead who waits on it
 */
function loopRoot(graph: Graph, start: string, lead: string): Omit<Root, "held"> {
  const way = wayRound(graph, start);
  const relation = way.findIndex((edge) => edge.blocks);
  const act = relation === -1 ? `set_state one ticket of the loop to Canceled, with a reason and confirm: true, to break it`
    : `${unlinkCall(way[relation].key, relation === 0 ? start : way[relation - 1].key)} breaks the loop`;
  return { key: start, reason: `${lead}: ${[start, ...way.map(({ key }) => key)].join(" → ")} (each waits on the next)`, act };
}

/**
 * The waits of a shortest way from `start` back to itself.
 * @param graph the tickets reached
 * @param start a ticket of a loop
 */
function wayRound(graph: Graph, start: string): readonly Edge[] {
  const ways = new Map(nextOf(graph.get(start)).map((edge) => [edge.key, [edge]]));
  for (const [at, way] of ways) {
    if (at === start) return way;
    for (const edge of nextOf(graph.get(at))) addUnseen(ways, edge.key, [...way, edge]);
  }
  return [];
}
