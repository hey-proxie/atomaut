// @ts-check
/**
 * module: how long a board stood with a free slot and queued work, worked out from its run log (HEY-297). PURE.
 *
 * A RUN THAT STAYED QUEUED BESIDE A FREE SLOT WAS NOT STARTABLE, so the log, which says when each run was queued, started and ended, counts days from before the board kept a figure of its own. What the log does not say is not
 * counted: the publish and new-ticket runs, which hold slots too, and a pause or another deliberate hold.
 */
import type { RunEvent, RunEventKind } from "../queue/run-log.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** A day in ms; a UTC day starts at a whole multiple of it. */
export const DAY_MS = 86_400_000;

/** What a run was doing: waiting in the queue, or holding a slot. */
type Phase = "queued" | "running";

/** A stretch a run spent in one phase. */
type Stretch = Readonly<{ phase: Phase; from: number; to: number }>;

/** A stretch of time. */
type Span = Readonly<{ from: number; to: number }>;

/** The stretches of a run's log read so far, and the one the log has not closed. */
type Walk = Readonly<{ closed: readonly Stretch[]; open: Readonly<{ phase: Phase; from: number }> | null }>;

/** The phase each kind of event puts its run in: null for one that leaves the queue and the slots; a kind not named moves it nowhere. */
const PHASE_AFTER: Readonly<Partial<Record<RunEventKind, Phase | null>>> = {
  queued: "queued", planned: "queued", requeued: "queued", round: "queued", started: "running", answered: "running", finished: null, removed: null, dismissed: null, "round-dropped": null,
};

/** One UTC day of a count: its date, its minutes of idle time, or null when the log begins after it, and whether it has not ended yet. */
export type IdleDay = Readonly<{ date: string; minutes: number | null; isSoFar: boolean }>;

/** The minutes of each of the last `days` UTC days up to `now`, today among them, in which a run of `queue` waited and a slot was free, oldest day first. PURE. */
export function idleDays(queue: Queue, days: number, now: number): IdleDay[] {
  const spans = idleSpans(queue, now);
  const logBegan = Math.min(...Object.values(queue.runLog ?? {}).flatMap((events) => events.slice(0, 1).map(({ at }) => at)));
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return Array.from({ length: days }, (_unused, index) => {
    const start = today - (days - 1 - index) * DAY_MS;
    const end = start + DAY_MS;
    const minutes = end <= logBegan ? null : Math.round(overlapMs(spans, { from: start, to: end }) / 60_000);
    return { date: new Date(start).toISOString().slice(0, 10), minutes, isSoFar: end > now };
  });
}

/** How much of `window` the `spans` cover, in ms. PURE. */
const overlapMs = (spans: readonly Span[], window: Span): number =>
  spans.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to, window.to) - Math.max(from, window.from)), 0);

/** The stretches of time in which a run waited and a slot was free, by the run log of `queue` up to `now`, with today's slot count. PURE. */
function idleSpans(queue: Queue, now: number): readonly Span[] {
  const stretches = Object.entries(queue.runLog ?? {}).flatMap(([key, events]) => stretchesOf(events, phaseNow(queue, key), now));
  const edges = [...new Set(stretches.flatMap(({ from, to }) => [from, to]))].sort((a, b) => a - b);
  return edges.slice(1).flatMap((to, index) => {
    const from = edges[index] as number;
    return isIdle(stretches.filter((each) => each.from <= from && each.to >= to), queue.max) ? [{ from, to }] : [];
  });
}

/** The stretches one run's `events` show. The last is open until `now` when the board still has the run in that phase (`still`), and is dropped otherwise, since the log never closed it. PURE. */
function stretchesOf(events: readonly RunEvent[], still: Phase | null, now: number): readonly Stretch[] {
  const { closed, open } = events.reduce(walked, { closed: [], open: null } as Walk);
  return open !== null && open.phase === still ? [...closed, { ...open, to: now }] : closed;
}

/** `walk` with `event` read: a change of phase closes the open stretch and opens the next. A start of a run that already reads as running drops the earlier stretch, which the log never closed. PURE. */
function walked(walk: Walk, event: RunEvent): Walk {
  if (event.kind === "started" && walk.open?.phase === "running") return { closed: walk.closed, open: { phase: "running", from: event.at } };
  const phase = phaseAfter(event);
  if (phase === undefined || phase === (walk.open?.phase ?? null)) return walk;
  const closed = walk.open === null ? walk.closed : [...walk.closed, { ...walk.open, to: event.at }];
  return { closed, open: phase === null ? null : { phase, from: event.at } };
}

/** The phase `event` puts its run in ({@link PHASE_AFTER}), or undefined when it moves it nowhere ({@link movesNothing}). PURE. */
const phaseAfter = (event: RunEvent): Phase | null | undefined => (movesNothing(event) ? undefined : PHASE_AFTER[event.kind]);

/** Whether `event` reads like a move and is none: it queues no work ({@link queuesNoWork}), or it is an answer that resumes no parked run: only one given through the board's answer route (`answer`) does. PURE. */
const movesNothing = (event: RunEvent): boolean => (event.kind === "answered" && event.by !== "answer") || queuesNoWork(event);

/**
 * Whether `event` is worded as queueing a run and queues no waiting work: a choice made for a run already started (`next`), a re-review, which queues no worker, and a talk session, which a person opens and whose removal or failure the log
 * does not say. PURE.
 */
const queuesNoWork = (event: RunEvent): boolean => (event.kind === "requeued" && event.next === true) || (event.kind === "round" && (event.cause === "rereview" || event.cause === "talk"));

/** The phase the run of `key` is in on the board of `queue` at this moment, or null when it is in neither or is not on it. PURE. */
function phaseNow(queue: Queue, key: string): Phase | null {
  const phase = queue.entries.find((entry) => entry.ticket.key === key)?.phase;
  if (phase === "queued") return "queued";
  return phase === "starting" || phase === "running" ? "running" : null;
}

/** Whether work waited beside a free slot while `active` were the stretches under way, on a board of `max` slots. The tickets of a batch start at one moment and share a slot. PURE. */
function isIdle(active: readonly Stretch[], max: number): boolean {
  const slots = new Set(active.filter(({ phase }) => phase === "running").map(({ from }) => from)).size;
  return slots < max && active.some(({ phase }) => phase === "queued");
}
