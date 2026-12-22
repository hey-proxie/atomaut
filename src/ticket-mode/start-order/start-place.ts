// @ts-check
/**
 * module: the place of each queued run in the start order, and why, as the board's status says it (HEY-276) -- PURE
 *
 * THE PLACES COME FROM THE WALK THE POOL STARTS RUNS BY (`walkStarts`), with no limit on slots, so the status cannot disagree with the pool. They are worked out as the queue is served, and never stored.
 */
import type { StartPlace } from "../board-view/view-types-and-filters.ts";
import { walkStarts } from "../queue.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf, slotsHeld } from "../queue/queue-transitions.ts";
import { retryTime } from "../queue/start-reads.ts";
import { LEVEL_UP_MS, leadersOf, levelOf, NOT_RECORDED, priorityRank, startKindOf, type StartKind, waitingSince } from "./order.ts";

const LEVEL_NAMES = ["urgent", "high", "medium", "low", "no priority"] as const;
const levelName = (rank: number): string => LEVEL_NAMES[rank - 1];

/** What each kind is called. A first start has no name: its reason says when it was queued. */
const KIND_WORDS: Readonly<Partial<Record<StartKind, string>>> = { decisions: "a Decisions round", interrupted: "stopped at work and queued again", talk: "a talk session", round: "a feedback round", step: "the next step of its plan", planned: "planned, and goes on to its first step" };

/**
 * The place at `now` of each queued run of `queue` that can start or keeps its planner's slot, by ticket key: none while the queue is paused. The tickets of a batch share a place, since they take one slot. PURE.
 */
export function startPlaces(queue: Queue, now: number): ReadonlyMap<string, StartPlace> {
  if (queue.paused) return new Map();
  const { walked, kept, ready, stacked } = walkStarts(queue, { free: Number.POSITIVE_INFINITY, now, fits: (entry) => entry.fitWait === undefined });
  const leaders = leadersOf(queue.entries, { now, ready });
  const placeable = withoutUnkept(walked, kept, queue.max - slotsHeld(queue));
  const runs = [...new Set(placeable.map(runOf))];
  return new Map(placeable.map((entry) => {
    const place = runs.indexOf(runOf(entry)) + 1;
    const reason = placeReason({ entry, leader: leaders.get(runOf(entry)) ?? entry, now, isStackedOn: stacked.has(entry.ticket.key) });
    return [entry.ticket.key, { place, reason, ...(kept.has(entry) ? { keepsSlot: true as const } : {}) }];
  }));
}

/**
 * The `walked` runs that have a place: all but one that would keep a slot (`kept`) when the `free` ones are taken before its turn. That run cannot start until its reads end, so the runs after it are counted without it. PURE.
 */
const withoutUnkept = (walked: readonly Entry[], kept: ReadonlySet<Entry>, free: number): Entry[] =>
  walked.filter((entry, index) => !kept.has(entry) || new Set(walked.slice(0, index + 1).map(runOf)).size <= free);

/** What a place's reason is worded from: the run, the member of its batch it stands by (itself when it has none), the clock, and whether a pull request is stacked on it. */
type Placed = Readonly<{ entry: Entry; leader: Entry; now: number; isStackedOn: boolean }>;

/** Why the run `placed` has its place, in the terms the order goes by: its level, how it came to it, its kind or when it was queued. PURE. */
function placeReason(placed: Placed): string {
  const { entry, leader, now, isStackedOn } = placed;
  const level = levelOf(leader, now);
  const daysUp = priorityRank(leader.ticket.priority) - level;
  return [
    levelName(level),
    ...(daysUp === 0 ? [] : [`up from ${levelName(level + daysUp)} after ${(daysUp * LEVEL_UP_MS) / 3_600_000} h`]),
    KIND_WORDS[startKindOf(leader)] ?? queuedWords(waitingSince(leader), now),
    ...(leader === entry ? [] : [`in one batch with ${leader.ticket.key}`]),
    ...(isStackedOn ? ["a run is stacked on it"] : []),
  ].join(", ");
}

/** When a run was queued, from its `queuedAt`, with the day once that is a day or more before `now`. PURE. */
const queuedWords = (queuedAt: number, now: number): string =>
  queuedAt === NOT_RECORDED ? "queued at a time not recorded" : `queued ${now - queuedAt < LEVEL_UP_MS ? "" : `${new Date(queuedAt).toISOString().slice(0, 10)} `}${retryTime(queuedAt)}`;
