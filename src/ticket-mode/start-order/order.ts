// @ts-check
/**
 * module: the order queued runs are offered a free slot in (HEY-276) -- the ticket's priority first, then the kind of run, then the longest wait. PURE
 *
 * THE QUEUE NEVER READ THE PRIORITY: it was walked in the order runs were added, so an urgent ticket waited behind every lower-priority run queued before it. A run that waits moves up one level for each full day, so a low
 * priority is not starved by a steady flow of higher ones.
 */
import { keysWithStackAbove } from "../board-view/stack-wait.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { isQueuedRound } from "../queue/queue-round-pulls.ts";
import { runOf } from "../queue/queue-transitions.ts";

/** How long a run waits to count one level higher, and again for each such time after it. */
export const LEVEL_UP_MS = 24 * 60 * 60_000;

/** The time of a run whose queueing nobody recorded: it goes before the runs of its level that have one, and has no wait to move up by. */
export const NOT_RECORDED = 0;

const URGENT = 1;
const NONE = 5;

/**
 * What a queued run is for: a Decisions round, a run the board stopped at work and queued again, a talk session, any other review round, a later step of its plan, the first step of an urgent run that
 * has been planned, or its first start.
 */
export type StartKind = "decisions" | "interrupted" | "talk" | "round" | "step" | "planned" | "first";

/** The order the kinds start in within one level: the first step of an urgent run that has been planned, as it goes on in its planner's slot, a Decisions round, a run that was at work when the board stopped it, other work already begun, then a first start. */
const KIND_RANK: Readonly<Record<StartKind, number>> = { planned: 0, decisions: 1, interrupted: 2, talk: 3, round: 3, step: 3, first: 4 };

/** What an order is worked out from: the clock, when there is one, and which queued runs can start, since a batch counts at the level of its best member that can. */
type OrderReading = Readonly<{ now?: number; ready: ReadonlySet<Entry> }>;

/**
 * The queued runs of `entries` in the order a free slot is offered to them, worked out from `reading`. Equal runs keep their places in the queue, and within a level a run with a pull request stacked on it goes ahead of the others of its
 * model ({@link stackedFirst}). PURE.
 */
export function inStartOrder(entries: readonly Entry[], reading: OrderReading): Entry[] {
  const leaders = leadersOf(entries, reading);
  const leaderOf = (entry: Entry): Entry => leaders.get(runOf(entry)) ?? entry;
  const compare = byStanding(reading.now);
  const sorted = entries.filter(({ phase }) => phase === "queued").sort((first, second) => compare(leaderOf(first), leaderOf(second)));
  const levels = groupedBy(sorted, (entry) => levelGroup(leaderOf(entry), reading.now));
  const stacked = keysWithStackAbove(entries);
  return [...levels.values()].flatMap((level) => stackedFirst(level, stacked));
}

/** Whether `entry` is a queued review round whose pull requests are approved (HEY-325): minutes of work that free a finished change. PURE. */
export const isApprovedRound = (entry: Entry): boolean => entry.approvedPulls === true && isQueuedRound(entry);

/**
 * `ordered`, the queued runs in start order, with each approved round ({@link isApprovedRound}) moved to just before the first new ticket of its own filed priority that `couldStart`, when that ticket is ahead of it, by waiting or by a run
 * stacked on it (HEY-325). A batch is of the highest priority filed among its tickets. The others keep their places, and approved rounds that move past the same ticket keep their order. A ticket that cannot start moves no round, so none passes
 * a higher priority for a ticket that would not have started. PURE.
 */
export function approvedRoundsAhead(ordered: readonly Entry[], couldStart: ReadonlySet<Entry>): Entry[] {
  const moved = [...ordered];
  const filed = filedRanks(ordered);
  const isNewTicketAt = (rank: number) => (entry: Entry): boolean => couldStart.has(entry) && startKindOf(entry) === "first" && filed.get(runOf(entry)) === rank;
  for (const round of ordered.filter(isApprovedRound)) movePast(moved, round, isNewTicketAt(priorityRank(round.ticket.priority)));
  return moved;
}

/** The highest priority filed among the tickets of each run of `entries`, as a {@link priorityRank}, by run. PURE. */
const filedRanks = (entries: readonly Entry[]): ReadonlyMap<string, number> =>
  new Map([...groupedBy(entries, runOf)].map(([run, members]) => [run, Math.min(...members.map((member) => priorityRank(member.ticket.priority)))]));

/** Moves `round` in `order` to just before the first entry ahead of it that `isPassed`, when there is one. */
function movePast(order: Entry[], round: Entry, isPassed: (entry: Entry) => boolean): void {
  const at = order.indexOf(round);
  const ahead = order.slice(0, at).findIndex(isPassed);
  if (ahead === -1) return;
  order.splice(at, 1);
  order.splice(ahead, 0, round);
}

/**
 * The entry each queued run of `entries` stands by, by run: its own, or for a batch, which takes one slot, the best placed of its members that can start (of all of them when none can), as `reading` says. PURE.
 */
export function leadersOf(entries: readonly Entry[], reading: OrderReading): ReadonlyMap<string, Entry> {
  const compare = byStanding(reading.now);
  const leaderAmong = (members: readonly Entry[]): Entry => {
    const able = members.filter((member) => reading.ready.has(member));
    return [...(able.length > 0 ? able : members)].sort(compare)[0];
  };
  const runs = groupedBy(entries.filter(({ phase }) => phase === "queued"), runOf);
  return new Map([...runs].map(([run, members]) => [run, leaderAmong(members)]));
}

/** Compare two runs by where they stand at `now`: the level, runs whose ticket is urgent before those that moved up to it, the kind, then the longest wait. PURE. */
const byStanding = (now: number | undefined) => (first: Entry, second: Entry): number =>
  levelGroup(first, now) - levelGroup(second, now) || KIND_RANK[startKindOf(first)] - KIND_RANK[startKindOf(second)] || waitingSince(first) - waitingSince(second);

/**
 * When the wait of the queued run `entry` began: its queueing, or for the planner's round for a wait cycle that of the run it replaced, whose place it holds. {@link NOT_RECORDED} for a run
 * whose saved entry names no time. PURE.
 */
export const waitingSince = (entry: Entry): number => (entry.cycleRound?.before ?? entry).queuedAt ?? NOT_RECORDED;

/** The level of the queued run `entry` at `now`, with the runs whose ticket is urgent in a group of their own, 0, ahead of those that moved up to urgent. PURE. */
const levelGroup = (entry: Entry, now: number | undefined): number => (isTicketUrgent(entry) ? 0 : levelOf(entry, now));

/** Whether the ticket of the queued run `entry` is urgent, and the run has not only moved up to urgent by waiting. PURE. */
export const isTicketUrgent = (entry: Entry): boolean => priorityRank(entry.ticket.priority) === URGENT;

/** The level the queued run `entry` counts at, as a {@link priorityRank}: its ticket's priority, one higher for each full day from its queueing to `now`, up to urgent. Without a clock no run moves up. PURE. */
export function levelOf(entry: Entry, now?: number): number {
  const since = waitingSince(entry);
  const days = now === undefined || since === NOT_RECORDED ? 0 : Math.max(0, Math.floor((now - since) / LEVEL_UP_MS));
  return Math.max(URGENT, priorityRank(entry.ticket.priority) - days);
}

/** The rank of the tracker's `priority` number: urgent (1), high, medium, low, then none (5), which the tracker writes 0. PURE. */
export const priorityRank = (priority: number): number => (priority >= URGENT && priority < NONE ? priority : NONE);

const LEVEL_NAMES = ["urgent", "high", "medium", "low", "no priority"] as const;

/** What the level `rank`, a {@link priorityRank}, is called. PURE. */
export const levelName = (rank: number): string => LEVEL_NAMES[rank - 1];

/** What the queued run `entry` is for. PURE. */
export function startKindOf(entry: Entry): StartKind {
  if (entry.decisions === true && entry.review !== undefined) return "decisions";
  if (entry.interruptedAt !== undefined && entry.interruptedAt === entry.queuedAt) return "interrupted";
  if (entry.talk === true) return "talk";
  if (entry.review !== undefined) return "round";
  if ((entry.steps ?? []).length > 0 || entry.continues !== undefined) return "step";
  return isTicketUrgent(entry) && entry.planned === true && entry.plan === undefined ? "planned" : "first";
}

/**
 * The runs of one level, `entries`, with those whose ticket is in `stacked`, as another run is stacked on it, moved ahead of the others of their model (A11-370): the runs of each model keep the places they hold between them, and are taken in
 * the order stack first, then as they were; none passes an urgent run that goes on from its planning. A run of another model keeps its place. A run with no model of its own is of the model that no run names. PURE.
 */
function stackedFirst(entries: readonly Entry[], stacked: ReadonlySet<string>): Entry[] {
  const isPromoted = (entry: Entry): boolean => stacked.has(entry.ticket.key) || startKindOf(entry) === "planned";
  const byModel = groupedBy(entries, (entry) => entry.model ?? "");
  const taken = new Map([...byModel].map(([model, runs]) => [model, [...runs.filter(isPromoted), ...runs.filter((run) => !isPromoted(run))].values()]));
  return entries.map((entry) => taken.get(entry.model ?? "")?.next().value ?? entry);
}

/** The `items` by what `keyOf` says of each: the groups in the order their first item came, and each group in the order given. PURE. */
function groupedBy<Item, Key>(items: readonly Item[], keyOf: (item: Item) => Key): Map<Key, Item[]> {
  const groups = new Map<Key, Item[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return groups;
}
