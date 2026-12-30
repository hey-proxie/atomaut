// @ts-check
/**
 * module: the place of each queued run in the start order, and why, as the board's status says it (HEY-276) -- PURE
 *
 * THE PLACES COME FROM THE WALK THE POOL STARTS RUNS BY (`walkStarts`), with no limit on slots, so the status cannot disagree with the pool. They are worked out as the queue is served, and never stored.
 */
import { isOnOpenPull } from "../board-view/pull-reviews/open-pull-rounds.ts";
import type { StartPlace } from "../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf, slotsHeld } from "../queue/queue-transitions.ts";
import { retryTime } from "../queue/waits/start-reads.ts";
import { walkStarts } from "../queue-store/queue/starts.ts";
import { isSelfQueuedFinding } from "../self-queued/after-priority.ts";
import { shortRunTurns } from "../short-run-turn/turn.ts";
import type { ShortRunTurn } from "../short-run-turn/turn.types.ts";
import { isApprovedRound, isTicketUrgent, leadersOf, LEVEL_UP_MS, levelName, levelOf, NOT_RECORDED, priorityRank, startKindOf, waitingSince } from "./order.ts";
import type { StartKind } from "./order.types.ts";
import type { Placed } from "./start-place.types.ts";

/** What each kind is called. A first start has no name: its reason says when it was queued. */
const KIND_WORDS: Readonly<Partial<Record<StartKind, string>>> = { decisions: "a Decisions round", interrupted: "stopped at work and queued again", talk: "a talk session", round: "a feedback round", step: "the next step of its plan", planned: "planned, and goes on to its first step" };

/**
 * The place at `now` of each queued run of `queue` that can start or keeps its planner's slot, by ticket key: none while the queue is paused. The tickets of a batch share a place, since they take one slot. A due short run (HEY-284) takes a slot
 * before them, so each place counts after those, and a due deciding round has none.
 */
export function startPlaces(queue: Queue, now: number): ReadonlyMap<string, StartPlace> {
  return queue.paused ? new Map() : placesBehind(queue, now, dueShortRuns(queue, now));
}

/** The places of {@link startPlaces} in the running `queue` at `now`, each counted after the `due` short runs. PURE. */
function placesBehind(queue: Queue, now: number, due: readonly ShortRunTurn[]): ReadonlyMap<string, StartPlace> {
  const { walked, kept, ready, stacked } = walkStarts(queue, { free: Infinity, now, fits: (entry) => entry.fitWait === undefined });
  const leaders = leadersOf(queue.entries, { now, ready });
  const placeable = withoutUnkept(withoutDueRounds(walked, due), kept, freeAfter(queue, due));
  const runs = [...new Set(placeable.map(runOf))];
  return new Map(placeable.map((entry) => {
    const place = runs.indexOf(runOf(entry)) + 1 + (kept.has(entry) ? 0 : due.length);
    const reason = placeReason({ entry, leader: leaders.get(runOf(entry)) ?? entry, now, isStackedOn: stacked.has(entry.ticket.key), isLastFinding: isSelfQueuedFinding(entry, queue) });
    return [entry.ticket.key, { place, reason, ...(kept.has(entry) && { keepsSlot: true as const }) }];
  }));
}

/** The due short runs of `queue` at `now` (HEY-284). PURE. */
const dueShortRuns = (queue: Queue, now: number): ShortRunTurn[] => shortRunTurns(queue, now).filter((turn) => turn.due);

/** The slots of `queue` free once the `due` short runs have theirs. PURE. */
const freeAfter = (queue: Queue, due: readonly ShortRunTurn[]): number => queue.max - slotsHeld(queue) - due.length;

/** The `walked` runs that are not a deciding round of the `due` short runs, which goes before them (HEY-284). PURE. */
function withoutDueRounds(walked: readonly Entry[], due: readonly ShortRunTurn[]): Entry[] {
  const rounds = new Set(due.filter(({ kind }) => kind === "decide").map(({ id }) => id));
  return walked.filter((entry) => !rounds.has(entry.ticket.key));
}

/**
 * The `walked` runs that have a place: all but one that would keep a slot (`kept`) when the `free` ones are taken before its turn. That run cannot start until its reads end, so the runs after it are counted without it. PURE.
 */
const withoutUnkept = (walked: readonly Entry[], kept: ReadonlySet<Entry>, free: number): Entry[] =>
  walked.filter((entry, index) => !kept.has(entry) || new Set(walked.slice(0, index + 1).map(runOf)).size <= free);


/** What a finding the board queued says in place of its level, which does not move it up (HEY-324). */
const FINDING_WORDS = "a finding the board queued, after every ticket with a priority";

/** Why the run `placed` has its place, in the terms the order goes by: its level, how it came to it, its kind or when it was queued, and that its open pull request puts it before new tickets (HEY-450). PURE. */
function placeReason(placed: Placed): string {
  const { entry, leader, now, isStackedOn, isLastFinding } = placed;
  return [
    ...(isLastFinding ? [FINDING_WORDS] : levelWords(leader, now)),
    kindWords(leader, now),
    ...(isTicketUrgent(leader) || !isOnOpenPull(leader) ? [] : ["before new tickets, as its pull request is open"]),
    ...(leader === entry ? [] : [`in one batch with ${leader.ticket.key}`]),
    ...(isStackedOn ? ["a run is stacked on it"] : []),
  ].join(", ");
}

/** What the run of `leader` is for, or when it was queued at `now` if it is a first start; an approved round says that it is one (HEY-325). PURE. */
function kindWords(leader: Entry, now: number): string {
  const words = KIND_WORDS[startKindOf(leader)] ?? queuedWords(waitingSince(leader), now);
  return isApprovedRound(leader) ? `${words} for an approved pull request` : words;
}

/** The level the run of `leader` counts at at `now`, and what it moved up from. PURE. */
function levelWords(leader: Entry, now: number): string[] {
  const level = levelOf(leader, now);
  const daysUp = priorityRank(leader.ticket.priority) - level;
  return [levelName(level), ...(daysUp === 0 ? [] : [`up from ${levelName(level + daysUp)} after ${(daysUp * LEVEL_UP_MS) / 3_600_000} h`])];
}

/** When a run was queued, from its `queuedAt`, with the day once that is a day or more before `now`. PURE. */
const queuedWords = (queuedAt: number, now: number): string =>
  queuedAt === NOT_RECORDED ? "queued at a time not recorded" : `queued ${now - queuedAt < LEVEL_UP_MS ? "" : `${new Date(queuedAt).toISOString().slice(0, 10)} `}${retryTime(queuedAt)}`;
